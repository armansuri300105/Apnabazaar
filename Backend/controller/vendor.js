import PRODUCT from "../models/product.js";
import ORDER from "../models/order.js"; // assuming you have an order model
import { sendOrderStatusMail } from "../emails/sendMail.js";
import USER from "../models/user.js";
import notification from "../models/notification.js";

// ✅ Add Product by Vendor
export const addVendorProduct = async (req, res) => {
  try {
    const { images, name, price, stock, description, category } = req.body;

    if (!name || !price || !description || !category || !images?.length) {
      return res.status(400).json({
        success: false,
        message: "All required fields must be filled",
      });
    }

    const newProduct = await PRODUCT.create({
      name,
      description,
      price,
      category,
      images,
      stock,
      vendor: req?.user?._id,
      status: "Pending"
    });

    const [, admins] = await Promise.all([
      USER.findByIdAndUpdate(
        req.user._id,
        { $push: { "vendor.products": newProduct._id } },
        { new: true }
      ),
      USER.find({ role: "Admin" }).select("_id").lean(),
    ]);

    const companyName = req.user?.vendor?.companyName || "Vendor";
    if (admins.length > 0) {
      await notification.insertMany(
        admins.map((admin) => ({
          receiver: admin._id,
          title: "New Product Added",
          message: `New Product Added by ${companyName}`,
          type: "new_product",
          isRead: false,
        }))
      );
    }

    return res.json({
      success: true,
      message: "Product added successfully",
      product: newProduct,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ success: false, message: err.message || "Server error" });
  }
};

export const editVendorProduct = async (req ,res) => {
  const {id, images, name, price, stock, description, category} = req.body;

  try {
    const product = await PRODUCT.findById(id)
    if (!product){
      return res.status(404).json({success:false, message: "Product Not Found"})
    }
    if (product.vendor?.toString() !== req.user._id.toString()) {
      return res.status(403).json({success:false, message: "Unauthorized to edit this product"})
    }

    product.name = name
    product.price = price
    product.stock = parseInt(stock, 10)
    product.description = description
    product.category = category
    product.images = images

    await product.save()
    return res.json({success: true, message: "Product Edited successfully"});
  } catch (error) {
    return res.status(500).json({success:false, message: error.message})
  }
}

// ✅ Get All Products of Logged-in Vendor
export const getVendorProducts = async (req, res) => {
  try {
    const products = await PRODUCT.find({ vendor: req?.user?._id, isActive: true }).lean();

    if (!products || products.length === 0) {
      return res.json({ success: true, products: [] });
    }

    const formattedProducts = products.map((p) => ({
      productID: p._id,
      ...p,
    }));

    return res.json({
      success: true,
      message: "All Products",
      items: products.length,
      products: formattedProducts,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ success: false, message: err.message || "Server error" });
  }
};

export const getVendorOrders = async (req, res) => {
  try {
    // Step 1: First find all products that belong to this vendor
    const vendorProducts = await PRODUCT.find({ vendor: req.user._id}).select('_id').lean();
    const vendorProductIds = vendorProducts.map(product => product._id);

    if (vendorProductIds.length === 0) {
      return res.json({ 
        success: true, 
        message: "No products found for this vendor",
        orders: [],
        totalOrders: 0
      });
    }

    // Step 2: Find orders that contain any of these products
    let orders = await ORDER.find({ 
        "items.product": { $in: vendorProductIds } 
    })
    .sort({ createdAt: -1 })
    .populate({
        path: "items.product",
        model: "Product",
        select: "name price images vendor"
    })
    .populate({
        path: "user", 
        model: "User",
        select: "name email"
    })
    .lean();
    
    if (!orders || orders.length === 0) {
      return res.json({ success: true, message: "No orders found for this vendor",orders: [],totalOrders: 0 });
    }

    const vendorIdStr = req.user._id.toString();

    // Step 3: Filter items to only include vendor's products and remove empty orders
    orders = orders
      .map(order => {
        const vendorItems = order.items.filter(
          item => item.product && 
                  item.product.vendor && 
                  item.product.vendor.toString() === vendorIdStr
        );
        
        if (vendorItems.length === 0) return null;
        
        // Calculate vendor-specific total
        const vendorTotal = vendorItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
        
        return { 
          ...order, 
          items: vendorItems,
          vendorTotal
        };
      })
      .filter(order => order !== null);

    return res.json({ success: true, message: "Vendor Orders Retrieved Successfully", orders, totalOrders: orders.length});
  } catch (err) {
    console.error("Error fetching vendor orders:", err);
    return res.status(500).json({ success: false, message: "Failed to fetch vendor orders",error: process.env.NODE_ENV === 'development' ? err.message : undefined});
  }
};

export const updateOrderStatus = async (req,res) => {
  try {
    const vendor_id = req?.user?._id;
    const { id, nextStatus } = req.body;

    if (!id || !nextStatus) {
      return res.status(400).json({
        success: false,
        message: "Order ID and next status are required",
      });
    }

    const existingOrder = await ORDER.findById(id)
      .populate({
        path: "items.product",
        model: "Product",
        select: "name price images vendor",
      })
      .populate("user", "name email");

    if (!existingOrder) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const vendorIdStr = vendor_id.toString();
    const vendorItems = (existingOrder.items || []).filter(
      (item) => item.product?.vendor?.toString() === vendorIdStr
    );
    if (vendorItems.length === 0) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized to update this order",
      });
    }

    const previousStatus = existingOrder.orderStatus;
    existingOrder.orderStatus = nextStatus;
    const updatedOrder = await existingOrder.save();

    if (nextStatus === "Delivered" && previousStatus !== "Delivered") {
      const vendorRevenue = vendorItems.reduce(
        (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0),
        0
      );
      await USER.findByIdAndUpdate(vendor_id, {
        $inc: { "vendor.totalOrders": 1, "vendor.totalRevenue": vendorRevenue },
      });
    }

    const to = updatedOrder?.shippingAddress?.email;
    const name = updatedOrder?.shippingAddress?.name;
    const orderId = updatedOrder?.orderId;

    if (to) {
      sendOrderStatusMail(to, name, orderId, nextStatus).catch((mailErr) => {
        console.error("Failed to send order status email:", mailErr);
      });
    }

    return res.json({
      success: true,
      message: "Order status updated successfully",
      order: updatedOrder,
    });
  } catch (error) {
    console.error("Error updating order status:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
}

export const removeProduct = async (req,res) => {
  try {
    const id = req.query.id;
    const product = await PRODUCT.findOne({_id:id});
    if (!product){
        return res.status(404).json({success: false, message: "Product not found with this id"});
    }
    if (product.vendor?.toString() !== req.user._id.toString()) {
        return res.status(403).json({success: false, message: "Unauthorized to delete this product"});
    }
    product.isActive = false
    product.status = "Deleted"
    await product.save()
    return res.json({success: true, message: "product successfully removed"});
  } catch (error) {
    return res.status(500).json({success: false, message: error.message});
  }
}

export const getVendorLast7DaysOrders = async (req, res) => {
  try {
    const vendorId = req.user._id;
    const vendorProductIds = await PRODUCT.find({ vendor: vendorId }).distinct("_id");
    if (vendorProductIds.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const result = await ORDER.aggregate([
      {
        $match: {
          createdAt: {
            $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
          },
          "items.product": { $in: vendorProductIds }
        }
      },
      { $unwind: "$items" },
      {
        $match: {
          "items.product": { $in: vendorProductIds }
        }
      },
      {
        $group: {
          _id: { $dateToString: { format: "%b %d", date: "$createdAt" } },
          orders: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } }
    ]);

    const formatted = result.map(r => ({
      date: r._id,
      orders: r.orders
    }));

    res.json({ success: true, data: formatted });
  } catch (error) {
    console.error("Error fetching vendor orders:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getVendorsOrdersByCategory = async (req, res) => {
  try {
    const vendorId = req?.user?._id;
    const vendorProductIds = await PRODUCT.find({ vendor: vendorId }).distinct("_id");
    if (vendorProductIds.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const result = await ORDER.aggregate([
      {
        $match: {
          "items.product": { $in: vendorProductIds }
        }
      },
      { $unwind: "$items" },
      {
        $match: {
          "items.product": { $in: vendorProductIds }
        }
      },
      {
        $lookup: {
          from: "products",
          localField: "items.product",
          foreignField: "_id",
          as: "productDetails"
        }
      },
      { $unwind: "$productDetails" },
      {
        $group: {
          _id: "$productDetails.category",
          value: { $sum: "$items.quantity" }
        }
      },
      {
        $project: {
          _id: 0,
          name: "$_id",
          value: 1
        }
      }
    ]);
    
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getNotifications = async (req,res) => {
  const vendor_id = req?.user?._id
  try {
    const notifications = await notification.find({receiver: vendor_id}).sort({ createdAt: -1 }).lean()

    return res.status(200).json({success: true, notifications})
  } catch (error) {
    res.status(500).json({success: false, message: error.message})
  }
}

export const readNotification = async (req,res) => {
  const {note_id} = req.body
  try {
    const note = await notification.findOneAndUpdate(
      { _id: note_id, receiver: req.user._id },
      { isRead: true },
      { new: true }
    )
    if (!note) return res.status(404).json({success: false, message: "Notification not Found!"})

    return res.status(200).json({success: true, message: "Notification Readed"})
  } catch (error) {
    res.status(500).json({success: false, message: error.message})
  }
}