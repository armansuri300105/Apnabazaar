// This file handles all user-related operations like signup, login, verification, and profile management

// Import necessary tools and services
import { getuser, setuserandcookies } from "../services/auth.js";  // Authentication helpers
import USER from "../models/user.js"                               // User database model
import axios from "axios"                                          // For making HTTP requests
import bcrypt from "bcrypt"                                        // For password security
import {oauth2Client} from "../services/googleAuth.js"             // Google login support
// Email sending functions for different scenarios
import { sendCancelledOrderMail, sendCustomerQueryMail, sendVendorApplicationMail, sendVerificationMail, sendForgotPasswordEmail, sendPasswordResetSuccessMail } from "../emails/sendMail.js";
import PRODUCT from "../models/product.js";                        // Product database model
import ORDER from "../models/order.js"                            // Order database model
import jwt from "jsonwebtoken";                                   // For creating secure tokens
import crypto from "crypto";

const SAFE_USER_SELECT = "-password -history -verificationToken -verificationTokenExpiry";
const VERIFICATION_TTL_MS = 15 * 60 * 1000;

const recomputeAverageRating = (reviews = []) => {
  if (!reviews.length) return 0;
  const total = reviews.reduce((sum, r) => sum + (Number(r.rating) || 0), 0);
  return parseFloat((total / reviews.length).toFixed(2));
};

// Handle new user registration
export const signup = async (req,res) => {
  try {
    // Get user information from the registration form
    const {name, email, phone, password} = req.body;
    if (!name || !email || !phone || !password || password.length < 8) {
      return res.status(400).json({success: false, message: "Name, email, phone and password (min 8 chars) are required"});
    }
    
    // Check if email is already registered
    const existing = await USER.findOne({email});
    if (existing){
        return res.json({success: false, message: "This Email already registered"})
    }

    // Secure the password and create verification token
    const saltround = 11;
    const hashedpass = await bcrypt.hash(password, saltround);
    const verificationToken = crypto.randomInt(100000, 1000000);
    const verificationTokenExpiry = Date.now() + VERIFICATION_TTL_MS;
    
    // Create new user account in database first
    const newUser = await USER.create({
        name,
        email,
        phone,
        password: hashedpass,
        verificationToken,
        verificationTokenExpiry,
        authProvider: "local"
    })

    // Create login token and set in browser cookies
    const token = setuserandcookies(res, newUser);
    
    // Send verification email to user
    await sendVerificationMail(email, verificationToken);
    return res.json({success: true, message: "user registered successfully", user: {name: newUser.name, email: newUser.email, phone: newUser.phone}, token});
  } catch (error) {
    return res.status(500).json({success: false, message: error.message})
  }
}

// Send or resend email verification code
export const sendVerification = async (req,res) => {
  try {
    const user_id = req?.user?._id
    const user = await USER.findById(user_id);
    
    if (!user){
        return res.status(404).json({success:false, message: "User Not Found"})
    }
    if (user.isVerified){
      return res.json({success: false, message: "Already verified"})
    }
    
    const verificationToken = crypto.randomInt(100000, 1000000);
    const verificationTokenExpiry = Date.now() + VERIFICATION_TTL_MS;
    user.verificationToken = verificationToken
    user.verificationTokenExpiry = verificationTokenExpiry
    const email = user?.email
    await user.save()
    await sendVerificationMail(email, verificationToken);

    res.status(200).json({success: true, message: `Verification code send to ${email}`})
  } catch (error) {
    return res.status(500).json({success: false, message: error.message})
  }
}

export const login = async (req,res) => {
    const {email , password} = req.body;
    try {
        const user = await USER.findOne({email});

        if (!user){
            return res.json({success: false, message: "user not registered"});
        }
        if (!user.password){
            return res.json({success: false, message: "Please sign in with Google for this account"});
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch){
            return res.json({success: false, message: "incorrect possword"});
        } else {
            const token = setuserandcookies(res, user);
            req.user = user
            return res.json({success: true, message: "user login successfully", token});
        }
    } catch (error) {
        return res.status(500).json({success: false, message: error.message});
    }
}

export const verifyEmail = async (req,res) => {
  try {
    const {Token} = req.query
    if (!Token) {
      return res.status(400).json({ success: false, message: "Verification token is required" });
    }
    const user = await USER.findOne({verificationToken: Token});
    if (!user){
        return res.status(404).json({ success: false, message: "Invalid or expired verification link" })
    }
    if (user?.verificationTokenExpiry < Date.now()){
        return res.status(401).json({ success: false, message: "Verification link has expired" });
    }

    await USER.updateOne(
        { _id: user._id },
        { $set: { isVerified: true }, $unset: { verificationToken: "", verificationTokenExpiry: "" } }
    );

    return res.status(200).json({ success: true, message: "User verified successfully" });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export const generateResetLink = async (req, res) => {
  try {
    const {email} = req.body;
    const user = await USER.findOne({ email });
    if (!user) {
      return res.json({ success: false, message: "User not registered" });
    }

    const verificationToken = jwt.sign(
      { id: user._id },
      process.env.SECRET_KEY,
      { expiresIn: "15m" }
    );

    const resetLink = `${process.env.client_url}/reset-password/${verificationToken}`;

    await sendForgotPasswordEmail(email, user.name, resetLink);

    return res.json({
      success: true,
      message: "Password reset link sent successfully",
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

export const resetPassword = async (req, res) => {
  try {
    const { verificationToken, password } = req.body;
    const decoded = jwt.verify(verificationToken, process.env.SECRET_KEY);
    const user = await USER.findById(decoded.id);

    console.log(decoded)

    if (!user) {
      return res.json({ success: false, message: "User not found" });
    }

    const saltround = 11;
    const hashedpass = await bcrypt.hash(password, saltround);

    user.password = hashedpass
    await user.save();

    await sendPasswordResetSuccessMail(user.email, user.name)

    return res.json({ success: true, message: "Password reset successfully" });
  } catch (error) {
    res.json({ success: false, message: "Invalid or expired token" });
  }
};

export const verify = (req,res) => {
    const {token} = req.body;
    if (!token) return res.status(400).json({success: false, message: "Token is required"});
    const user = getuser(token);
    if (!user) return res.status(401).json({success: false, message: "Invalid or expired token"});
    return res.json({success: true, message: "user is verified", user})
}

export const googleLogin = async (req,res) => {
    try {
      const {code} = req.query;
      const googleres = await oauth2Client.getToken(code);
      oauth2Client.setCredentials(googleres.tokens);
      const userRes = await axios.get(`https://www.googleapis.com/oauth2/v1/userinfo?alt=json&access_token=${googleres.tokens.access_token}`);
      const {email, name } = userRes.data;
      let user = await USER.findOne({email});
      if (!user){
          const newUser = await USER.create({
              email,
              name,
              authProvider: "google",
              isVerified: true,
          });
          user = newUser;
      }
      const token = setuserandcookies(res, user);
      req.user = user
      res.send({success: true,user: {email,name,token}})
    } catch (error) {
        console.log("Error while authenticating user: ", error.message);
        res.send({success: false, message: "Error while authenticating user: ", error: error.message});
    }
}

export const authCheck = async (req,res) => {
    try {
        const token = req?.cookies?.token
        if (!token){
            return res.send({isAuthenticate: false, message: "UnAutharized Access"})
        }
        const decodeUser = getuser(token)
        if (!decodeUser){
            return res.send({isAuthenticate: false, message: "UnAutharized Access"})
        }
        const email = decodeUser?.email
        const user = await USER.findOne({email}).select(SAFE_USER_SELECT).lean();
        if (!user){
            return res.send({isAuthenticate: false, message: "UnAutharized Access"})
        }
        return res.send({ isAuthenticate: true, message: "Authenticate user", user, role: user.role })
    } catch (error) {
        res.send({ isAuthenticate: false, message: error.message })
    }
}

export const updateWishlist = async (req,res) => {
    try {
        const user = await USER.findByIdAndUpdate(
            req.user._id,
            { $addToSet: { wishlist: req.params.Productid } },
            { new: true }
        ).populate("wishlist");
        res.json(user.wishlist);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
}

export const deleteWishlist = async (req,res) => {
    try {
        const user = await USER.findByIdAndUpdate(
            req.user._id,
            { $pull: { wishlist: req.params.Productid } },
            { new: true }
        ).populate("wishlist");
        res.json(user.wishlist);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
}

export const logout = (req,res) => {
    try{
        res.clearCookie("token", {
            // httpOnly: true,
            // secure: false,
            // sameSite: "lax",
            httpOnly: true,
            secure: true,
            sameSite: "none",
        });
        res.status(200).json({ message: "Logout successful" , success: true});
    } catch (err) {
        res.status(500).json({ message: err.message , success: false});
    }
}

export const getWishlist = async (req,res) => {
    try {
        const data = await USER.findById(req.user._id).select("wishlist").populate({
        path: "wishlist",
        match: { isActive: true },
      }).lean();
        return res.status(200).json({success: true, data})
    } catch (error) {
        res.status(500).json({ message: error.message , success: false});
    }
}

export const updateUser = async (req, res) => {
  const formData = req.body;

  try {
    const user = await USER.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const emailChanged = formData.email && formData.email !== user.email;
    const fullName = [formData.firstName, formData.lastName].filter(Boolean).join(" ").trim();

    const data = {};
    if (fullName) data.name = fullName;
    if (formData.email) data.email = formData.email;
    if (formData.phone !== undefined) data.phone = formData.phone;

    if (emailChanged) {
      data.isVerified = false;
    }

    const updatedUser = await USER.findByIdAndUpdate(
      req.user._id,
      { $set: data },
      { new: true, runValidators: true }
    ).select(SAFE_USER_SELECT);

    if (emailChanged && updatedUser) {
      setuserandcookies(res, updatedUser);
    }

    res
      .status(200)
      .json({ success: true, message: "User updated successfully", user: updatedUser });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const addVendor = async (req, res) => {
  try {
    const { companyName, address } = req.body;
    const userId = req.user?._id;

    if (!companyName || !address) {
      return res
        .status(400)
        .json({ success: false, message: "Company name and address are required" });
    }

    const user = await USER.findById(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    if (user.role === "vendor") {
      return res
        .status(400)
        .json({ success: false, message: "You are already a vendor" });
    }

    user.vendor = {
      companyName,
      address,
      status: "Pending",
      appliedAt: new Date(),
    };
    user.role = "vendor";

    await user.save();

    await sendVendorApplicationMail("arshadmansuri572@gmail.com", user?.name, user?.email)

    res.status(200).json({
      success: true,
      message: "Vendor application submitted successfully",
      vendor: user.vendor,
    });
  } catch (err) {
    console.error("Error in addVendor:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

export const interection = async (req, res) => {
  const data = req.body;
  const userId = req.user?._id;

  try {
    const userHistory = (data?.products || [])
      .filter(p => p?.product && Object.keys(p.product).length > 0)
      .map(p => {
        const duration = Number(p?.duration);
        return {
          productID: p?.product?.productID,
          event: {
            type: p?.event?.type || "unknown",
            timeStamp: p?.event?.time || new Date().toISOString(),
          },
          time: p?.time || new Date().toISOString(),
          duration: !isNaN(duration) ? duration : 0,
        };
      });

    if (userHistory.length === 0) {
      return res.status(200).json({
        success: true,
        message: "No valid product data to save",
      });
    }

    // Cap stored interaction history to most recent 500 entries to prevent unbounded document growth
    const updated = await USER.findByIdAndUpdate(
      userId,
      { $push: { history: { $each: userHistory, $slice: -500 } } },
      { new: false }
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: "User Not Found" });
    }

    res.status(200).json({
      success: true,
      message: "Data saved successfully",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const addRatingReview = async (req,res) => {
  try {
      const reviewData = req.body
      const ProductID = reviewData?.productID
      const product = await PRODUCT.findOne({_id: ProductID})
      if (!product){
          return res.status(404).json({success: false, message: "Product not found"})
      }
      product.reviews.push({
          user: req.user._id,
          username: req.user.name || reviewData.name,
          rating: reviewData.rating,
          comment: reviewData.review,
          createdAt: reviewData.date || new Date()
      });
      product.ratings.count = product.reviews.length;
      product.ratings.average = recomputeAverageRating(product.reviews);
      await product.save()
      return res.status(200).json({ success: true, message: "Review added successfully"})
    } catch (error) {
        res.status(500).json({success: false, message: error.message})
    }
}

export const editReview = async (req, res) => {
  try {
    const data = req.body
    const { productID, rating, review } = data
    const userId = req.user._id.toString();

    const product = await PRODUCT.findById(productID)
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" })
    }

    const reviewIndex = product.reviews.findIndex(r => r.user?.toString() === userId)

    if (reviewIndex === -1) {
      return res.status(404).json({ success: false, message: "Review not found for this user" })
    }

    product.reviews[reviewIndex].rating = rating
    product.reviews[reviewIndex].comment = review
    product.reviews[reviewIndex].createdAt = new Date()

    product.ratings.count = product.reviews.length
    product.ratings.average = recomputeAverageRating(product.reviews)

    await product.save()

    return res.status(200).json({
      success: true,
      message: "Review updated successfully",
      reviews: product.reviews
    })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
}

export const deleteReview = async (req, res) => {
  try {
    const { productID } = req.query
    const userID = req?.user?._id

    const product = await PRODUCT.findById(productID)
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" })
    }

    // Filter out the user's review
    const updatedReviews = product.reviews.filter(
      (r) => r.user?.toString() !== userID.toString()
    )

    if (updatedReviews.length === product.reviews.length) {
      return res.status(404).json({ success: false, message: "Review not found" })
    }

    product.reviews = updatedReviews
    product.ratings.count = updatedReviews.length
    product.ratings.average = recomputeAverageRating(updatedReviews)

    await product.save()

    return res.status(200).json({
      success: true,
      message: "Review deleted successfully",
      reviews: product.reviews
    })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
}

export const chat = async (req, res) => {
  const user_id = req?.user?._id;
  try {
    const { input } = req.body;

    if (!input) {
      return res.status(400).json({ success: false, message: "Input is required" });
    }

    const lowerInput = input.toLowerCase();

    switch (lowerInput) {
      case "order related":
        return res.json({
          success: true,
          message: "Please choose an option related to your orders:",
          options: ["Recent Order", "All Orders", "Track Order", "Back"],
        });

      case "product related":
        return res.json({
          success: true,
          message: "Need help with products? Select an option below:",
          options: ["Request Product", "Back"],
        });

      case "others":
        return res.json({
          success: true,
          message: "You can chat with our AI assistant for general help 💬",
          options: ["Chat with AI Assistant", "Back"],
        });

      case "recent order": {
        const user = await USER.findById(user_id).select("orders").populate({ path: "orders", select: "orderId orderStatus" }).lean();
        if (!user || !user.orders?.length)
          return res.json({
            success: true,
            message: "You have no recent orders 😔",
            options: ["Back"],
          });

        const recentOrder = user.orders[user.orders.length - 1];
        return res.json({
          success: true,
          message: `🛍️ Your most recent order (${recentOrder.orderId}) is currently *${recentOrder.orderStatus}* 🚚`,
          options: ["Track Order", "Back"],
        });
      }

      case "all orders": {
        const user = await USER.findById(user_id).select("orders").lean();
        if (!user)
          return res.json({
            success: true,
            message: "User not found. Please log in again.",
            options: ["Back"],
          });

        const totalOrder = user.orders?.length || 0;
        return res.json({
          success: true,
          message: `You have ${totalOrder} total orders. Would you like to track your latest one?`,
          options: ["Track Order", "Back"],
        });
      }

      case "track order": {
        const latestOrder = await ORDER.findOne({ user: user_id }).sort({ createdAt: -1 }).select("orderId orderStatus createdAt").lean();
        if (!latestOrder)
          return res.json({
            success: true,
            message: "No orders found to track 😅",
            options: ["Back"],
          });

        return res.json({
          success: true,
          message: `📦 *Order Details*\n\nOrder ID: ${latestOrder.orderId}\nStatus: ${latestOrder.orderStatus}\nEstimated Delivery: ${new Date(latestOrder.createdAt).toDateString()}`,
          options: ["Back"],
        });
      }

      case "request product":
        return res.json({
          success: true,
          message: "Please share the product name or details you want us to add 🛒",
          options: ["Back"],
        });

      case "chat with ai assistant":
        return res.json({
          success: true,
          message: "Hi there! 👋 I’m your AI assistant. How can I help you today?",
          options: ["Back"],
        });

      case "back":
        return res.json({
          success: true,
          message: "Welcome back! How can we assist you today?",
          options: ["Order Related", "Product Related", "Others"],
        });

      default:
        return res.json({
          success: true,
          message: "Sorry, I didn’t quite get that. Please select a valid option:",
          options: ["Order Related", "Product Related", "Others"],
        });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateAddress = async (req,res) => {
    try {
        const user_id = req.user._id;
        const address = req.body
        const user = await USER.findById(user_id)
        if (!user){
          return res.status(404).json({success: false, message: "User Not Found!"})
        }

        user.addresses = user.addresses.map(addr => (addr.id === address.id) ? address : addr)
        await user.save()
        
        return res.status(200).json({success: true, message: "Address Updated Successfully"})
    } catch (error) {
        return res.status(500).json({success: false, message: error.message})
    }
}

export const sendMail = async (req,res) => {
  try {
    const data = req.body
    await sendCustomerQueryMail("arshadmansuri572@gmail.com", data?.name, data?.category, data?.subject, data?.message)
    return res.status(200).json({success: true, message: "Email sent successfully"})
  } catch (error) {
    return res.status(500).json({success: false, message: error.message})
  }
}

export const cancelOrder = async (req,res) => {
  try {
    const user_id = req.user._id
    const {orderId, reason, note} = req.body
    const order = await ORDER.findOne({orderId})
    if (!order){
      return res.status(404).json({success: false, message: "Order not found!"})
    }
    if (order.user?.toString() !== user_id.toString()) {
      return res.status(403).json({success: false, message: "Unauthorized to cancel this order"})
    }

    if (["Delivered", "Cancelled"].includes(order.orderStatus)) {
      return res.status(400).json({ success: false, message: "Order cannot be cancelled" });
    }

    order.orderStatus = "Cancelled"
    order.cancelInfo = {
      reason,
      note,
      cancelledAt: Date.now()
    }
    await order.save()
    const user = await USER.findById(user_id)
    if (user) {
      user.totalSpent = Math.max(0, (user.totalSpent || 0) - (order.totalAmount || 0))
      await user.save()
      await sendCancelledOrderMail(user.email, user.name, order.orderId, reason, "Completed")
    }
    return res.status(200).json({success: true, message: "order cancelled successfully!"})
  } catch (error) {
    return res.status(500).json({success: false, message: error.message})
  }
}