// This file handles all order-related operations including creating orders, processing payments, and managing order status

// Import necessary tools and services
import Razorpay from 'razorpay';                                      // Payment gateway integration
import PRODUCT from "../models/product.js";                           // Product database model
import ORDER from "../models/order.js";                               // Order database model
import crypto from 'crypto';                                          // For security operations
import 'dotenv/config';                                               // Environment configuration
import USER from '../models/user.js';                                 // User database model
import { generateOrderId } from '../services/generateOrderId.js';     // Custom order ID generator
import { sendOrderConfirmation, sendOrderToVendor } from '../emails/sendMail.js';  // Email notifications
import notification from '../models/notification.js';                 // In-app notifications
import mongoose from 'mongoose';                                      // Database operations

// Set up payment gateway with security credentials
const instance = new Razorpay({
  key_id: process.env.RAZORPAY_ID_KEY,
  key_secret: process.env.RAZORPAY_SECRET_KEY
});

/**
 * Batch-fetches all requested products, aggregates duplicate line-item quantities,
 * validates stock availability, and computes authoritative server-side totals.
 */
const prepareOrderItemsAndTotals = async (items, deliveryMethod, session = null) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw Object.assign(new Error("Order items cannot be empty"), { status: 400 });
  }

  const qtyByProductId = new Map();
  for (const item of items) {
    const id = item?.productID?.toString();
    const qty = Number(item?.quantity);
    if (!id || !mongoose.Types.ObjectId.isValid(id) || !Number.isInteger(qty) || qty < 1) {
      throw Object.assign(new Error("Invalid product item or quantity"), { status: 400 });
    }
    qtyByProductId.set(id, (qtyByProductId.get(id) || 0) + qty);
  }

  const uniqueIds = Array.from(qtyByProductId.keys());
  let productQuery = PRODUCT.find({ _id: { $in: uniqueIds } })
    .populate("vendor", "email name")
    .lean();
  if (session) productQuery = productQuery.session(session);

  const products = await productQuery;
  const productMap = new Map(products.map((p) => [p._id.toString(), p]));

  let subtotal = 0;
  const vendorsMap = new Map();
  const stockUpdates = [];
  const finalItems = [];
  const confirmationItems = [];

  for (const [productId, quantity] of qtyByProductId.entries()) {
    const product = productMap.get(productId);
    if (!product) {
      throw Object.assign(new Error(`Product not found for ID ${productId}`), { status: 400 });
    }
    if ((product.stock || 0) < quantity) {
      throw Object.assign(
        new Error(`Insufficient stock for ${product.name}. Available: ${product.stock || 0}`),
        { status: 400 }
      );
    }

    const unitPrice = Number(product.price) || 0;
    subtotal += unitPrice * quantity;

    stockUpdates.push({ productId: product._id, quantity });
    finalItems.push({ product: product._id, quantity, price: unitPrice });
    confirmationItems.push({
      name: product.name,
      quantity,
      price: unitPrice,
      images: product.images || [],
    });

    const vendorId = product.vendor?._id || product.vendor;
    const vendorEmail = product.vendor?.email;
    const vendorKey = vendorEmail || vendorId?.toString() || "unknown";
    if (!vendorsMap.has(vendorKey)) {
      vendorsMap.set(vendorKey, {
        vendor_id: vendorId,
        email: vendorEmail,
        name: product.vendor?.name || "Vendor",
        products: [],
      });
    }
    vendorsMap.get(vendorKey).products.push({
      productID: product._id,
      name: product.name,
      price: unitPrice,
      quantity,
      images: product.images || [],
    });
  }

  // Authoritative pricing aligned with checkout display:
  // 2% platform fee + delivery (free >= 499, else 40; Express always 60)
  const platformFee = subtotal * 0.02;
  let delivery = subtotal >= 499 ? 0 : 40;
  if (deliveryMethod === 'Express') delivery = 60;
  const totalAmount = parseFloat((subtotal + platformFee + delivery).toFixed(2));

  return {
    totalAmount,
    vendors: Array.from(vendorsMap.values()),
    stockUpdates,
    finalItems,
    confirmationItems,
  };
};

const dispatchOrderSideEffects = async ({ vendors, newOrder, shippingAddress, authUser, confirmationItems, totalAmount }) => {
  const vendorNotifications = vendors
    .filter((v) => v.vendor_id)
    .map((v) => ({
      receiver: v.vendor_id,
      title: "New Order",
      message: `You have received a new Order ${newOrder.orderId}`,
      type: "new_order",
      isRead: false,
    }));

  const tasks = [];
  if (vendorNotifications.length > 0) {
    tasks.push(notification.insertMany(vendorNotifications));
  }
  for (const v of vendors) {
    if (v.email) {
      tasks.push(
        sendOrderToVendor(
          v.email,
          v.name || "Vendor",
          newOrder.orderId,
          v.products,
          shippingAddress,
          authUser?.name || shippingAddress?.name || "Customer"
        )
      );
    }
  }
  if (authUser?.email) {
    tasks.push(
      sendOrderConfirmation(
        authUser.email,
        authUser.name || "Customer",
        newOrder.orderId,
        confirmationItems,
        totalAmount
      )
    );
  }

  const results = await Promise.allSettled(tasks);
  for (const r of results) {
    if (r.status === "rejected") {
      console.error("Post-order side-effect failed:", r.reason);
    }
  }
};

const persistOrderInTransaction = async ({
  authUser,
  items,
  shippingAddress,
  paymentMethod,
  deliveryMethod,
  paymentStatus,
}) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const prepared = await prepareOrderItemsAndTotals(items, deliveryMethod, session);

    // Single atomic bulkWrite for all stock decrements
    const bulkResult = await PRODUCT.bulkWrite(
      prepared.stockUpdates.map((update) => ({
        updateOne: {
          filter: { _id: update.productId, stock: { $gte: update.quantity } },
          update: { $inc: { stock: -update.quantity } },
        },
      })),
      { session }
    );

    if (bulkResult.modifiedCount !== prepared.stockUpdates.length) {
      throw Object.assign(
        new Error("One or more products sold out during final stock check."),
        { status: 400 }
      );
    }

    const newOrder = new ORDER({
      orderId: generateOrderId(),
      user: authUser._id,
      items: prepared.finalItems,
      shippingAddress,
      deliveryMethod,
      paymentMethod,
      paymentStatus,
      orderStatus: 'Processing',
      totalAmount: prepared.totalAmount,
    });

    await newOrder.save({ session });

    const userUpdate = {
      $push: { orders: newOrder._id },
      $inc: { totalSpent: prepared.totalAmount },
    };
    if (shippingAddress?.remember) {
      userUpdate.$push.addresses = shippingAddress;
    }
    await USER.findByIdAndUpdate(authUser._id, userUpdate, { new: true, session });

    await session.commitTransaction();
    session.endSession();

    return { newOrder, prepared };
  } catch (error) {
    await session.abortTransaction();
    session.endSession();
    throw error;
  }
};

// Handle creation of new orders
export const CreateOrder = async (req, res) => {
  const { items, shippingAddress, paymentMethod, deliveryMethod } = req.body;
  const authUser = req.user;

  try {
    if (paymentMethod === 'COD') {
      const { newOrder, prepared } = await persistOrderInTransaction({
        authUser,
        items,
        shippingAddress,
        paymentMethod,
        deliveryMethod,
        paymentStatus: 'Pending',
      });

      await dispatchOrderSideEffects({
        vendors: prepared.vendors,
        newOrder,
        shippingAddress,
        authUser,
        confirmationItems: prepared.confirmationItems,
        totalAmount: prepared.totalAmount,
      });

      return res.status(200).json({ success: true, message: "Order saved successfully", orderid: newOrder._id });
    }

    // Online payment pre-check (read-only, no transaction needed)
    const { totalAmount } = await prepareOrderItemsAndTotals(items, deliveryMethod);

    const orderId = generateOrderId();
    const orderOptions = {
      amount: Math.round(totalAmount * 100),
      currency: 'INR',
      receipt: orderId
    };

    const order = await instance.orders.create(orderOptions);
    return res.json({
      success: true,
      key_id: process.env.RAZORPAY_ID_KEY,
      amount: order.amount,
      order_id: order.id,
      product_name: authUser.name,
      description: "E-commerce Order Payment",
      contact: authUser.phone,
      name: authUser.name,
      email: authUser.email,
      totalAmount
    });
  } catch (error) {
    console.error('CreateOrder error:', error);
    const status = error.status || 500;
    return res.status(status).json({
      success: false,
      message: error.message || "Order processing failed",
      error: error.message
    });
  }
};

export const verifyPayment = async (req, res) => {
  const { payment_id, order_id, signature, orderData } = req.body;
  const authUser = req.user;

  // 1. Verify Razorpay Signature
  const shasum = crypto.createHmac('sha256', process.env.RAZORPAY_SECRET_KEY);
  shasum.update(order_id + "|" + payment_id);
  const generated_signature = shasum.digest('hex');

  if (generated_signature !== signature) {
    return res.status(400).json({ success: false, message: "Payment verification failed" });
  }

  try {
    const { newOrder, prepared } = await persistOrderInTransaction({
      authUser,
      items: orderData?.items,
      shippingAddress: orderData?.shippingAddress,
      paymentMethod: orderData?.paymentMethod || 'ONLINE',
      deliveryMethod: orderData?.deliveryMethod,
      paymentStatus: 'Paid',
    });

    await dispatchOrderSideEffects({
      vendors: prepared.vendors,
      newOrder,
      shippingAddress: orderData?.shippingAddress,
      authUser,
      confirmationItems: prepared.confirmationItems,
      totalAmount: prepared.totalAmount,
    });

    return res.status(200).json({ success: true, message: "Order saved successfully", orderid: newOrder._id });
  } catch (error) {
    console.error('verifyPayment error:', error);
    const status = error.status || 500;
    return res.status(status).json({
      success: false,
      message: error.message || 'Error saving order after payment verification',
      error: error.message
    });
  }
};

export const getOrders = async (req, res) => {
  try {
    const userId = req?.user?._id;

    if (!userId) {
      return res.status(400).json({ message: "User ID not provided" });
    }

    const orders = await ORDER.find({ user: userId })
      .sort({ createdAt: -1 })
      .select("orderId items totalAmount createdAt orderStatus")
      .populate({
        path: "items.product",
        model: "Product",
        select: "name price images"
      })
      .lean();

    if (!orders || orders.length === 0) {
      return res.json({ success: true, orders: [], message: "No orders found for this user" });
    }

    return res.status(200).json({ orders });
  } catch (error) {
    return res.status(500).json({ message: "Error fetching orders", error: error.message });
  }
};

export const getOrder = async (req, res) => {
  const { id } = req.query;
  try {
    const order = await ORDER.findById(id).populate("items.product").lean();
    if (!order) {
      return res.status(404).json({ success: false, message: "Order Not Found" });
    }
    if (order.user?.toString() !== req.user._id.toString() && req.user.role !== "Admin") {
      return res.status(403).json({ success: false, message: "Unauthorized access to order" });
    }
    return res.status(200).json({ success: true, order });
  } catch (error) {
    return res.status(500).json({ message: 'Error fetching order', error: error.message });
  }
};

export const getOrderByID = async (req, res) => {
  const { orderId } = req.query;
  try {
    const order = await ORDER.findOne({ orderId }).populate("items.product").lean();
    if (!order) {
      return res.status(404).json({ success: false, message: "Order Not Found" });
    }
    if (order.user?.toString() !== req.user._id.toString() && req.user.role !== "Admin") {
      return res.status(403).json({ success: false, message: "Unauthorized access to order" });
    }
    return res.status(200).json({ success: true, order });
  } catch (error) {
    return res.status(500).json({ message: 'Error fetching order', error: error.message });
  }
};
