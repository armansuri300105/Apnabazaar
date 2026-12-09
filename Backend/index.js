// Main server file that sets up and runs the e-commerce website's backend

// Import required packages and functionalities
// express: Creates the web server
// routes: Different sections of the website (user, product, order, etc.)
import express from "express";
import mongoose from "mongoose";
import user from "./routes/user.js";
import product from "./routes/product.js";
import order from "./routes/order.js";
import admin from "./routes/admin.js";
import vendor from "./routes/vendor.js";
import chatBot from "./routes/chatBot.js";
import cors from "cors";
import dotenv from "dotenv";
import { connect } from "./connection/connection.js";
import cookieParser from "cookie-parser";
dotenv.config();

// Create the main server application
const app = express();
const PORT = process.env.PORT || 3000;

// Set up server to handle different types of data
app.use(express.urlencoded({ extended: true, limit: "1mb" }));  // Handle form data
app.use(express.json({ limit: "1mb" }));                        // Handle JSON data
app.use(cookieParser());                                        // Handle cookies for user sessions

// Security settings: Define which websites can access this server
app.use(cors({
    origin: ["https://apnabzaar.netlify.app", "https://apnabazaaradmin.netlify.app", "http://localhost:5173", "http://localhost:5174"],
    credentials: true
}));

// Database connection string - where all the data is stored
const url = process.env.MONGO_URL || "mongodb://localhost:27017/E-Commerce";

// Set up different sections of the website
// Each section handles different features like shopping, ordering, etc.
app.use('/api/user', user);        // User features (login, profile, etc.)
app.use('/api/product', product); // Product features (listing, details, etc.)
app.use('/api/order', order);     // Order features (cart, checkout, etc.)
app.use('/api/admin', admin);     // Admin features (management tools)
app.use('/api/vendor', vendor);   // Vendor features (selling tools)
app.use('/api/chat', chatBot);    // AI shopping assistant

app.get('/', (req, res) => {
    res.send("E-Commerce Website Backend is Running");
});

const healthHandler = (req, res) => {
    const isDbConnected = mongoose.connection.readyState === 1;
    res.status(isDbConnected ? 200 : 503).json({
        status: isDbConnected ? "ok" : "degraded",
        db: isDbConnected ? "connected" : "disconnected",
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
    });
};

app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

// Global error handler for forwarded async errors
app.use((err, req, res, next) => {
    console.error("Unhandled server error:", err);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({ success: false, message: err.message || "Internal server error" });
});

// Connect to the database before accepting traffic
const startServer = async () => {
    try {
        await connect(url);
        app.listen(PORT, () => {
            console.log(`Server run on port ${PORT}`);
        });
    } catch (error) {
        console.error("Failed to start server:", error);
        process.exit(1);
    }
};

startServer();
