// This file handles all product-related operations like searching, listing, and retrieving product details

// Import the product database structure
import PRODUCT from "../models/product.js";

const escapeRegex = (str = "") => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Get all products in a specific category
export const getproduct = async (req, res) => {
  try {
    const { cat } = req.query;  // Get category from the request
    const products = await PRODUCT.find({ category: cat, isActive: true }).lean();
    if (products.length === 0) {
      return res.json({ message: `Products not found with category ${cat}`, products: [] });
    }
    return res.json({ success: true, message: `Products with category ${cat}`, items: products.length, products });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// Get all active products in the store
export const getallproducts = async (req, res) => {
  try {
    // Find all products that are active (available for sale)
    const products = await PRODUCT.find({ isActive: true }).lean();
    if (products.length === 0) return res.json({ message: `Products not found`, products: [] });

    const formattedProducts = products.map((p) => ({
      productID: p._id,
      ...p,
    }));
    return res.json({ success: true, message: `All Products`, items: products.length, products: formattedProducts });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// Get detailed information about a specific product
export const getproductsbyid = async (req, res) => {
  try {
    const { id } = req.query;  // Get product ID from the request
    if (!id) return res.status(400).json({ success: false, message: "Product id is required" });

    // Find product and include safe vendor (seller) information only
    const product = await PRODUCT.findOne({ _id: id })
      .populate("vendor", "name email vendor.companyName vendor.address vendor.status")
      .lean();

    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    const formattedProduct = {
      productID: product._id,
      ...product,
    };
    return res.json({ success: true, product: formattedProduct });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

// Search for products by name
export const searchProduct = async (req, res) => {
  try {
    const { name } = req.query;  // Get search term from request
    let products = [];

    if (name && name.trim()) {
      const safePattern = escapeRegex(name.trim());
      // Find products whose names match the search term (case insensitive)
      const matchedProducts = await PRODUCT.find({
        name: { $regex: safePattern, $options: "i" },
        isActive: true  // Only show active products
      }).lean();

      if (matchedProducts.length > 0) {
        // Get all products from the same categories as matched products
        const categories = [...new Set(matchedProducts.map(p => p.category))];
        const categoryProducts = await PRODUCT.find({
          category: { $in: categories },
          isActive: true
        }).lean();

        const allProductsMap = new Map();
        for (const p of matchedProducts) allProductsMap.set(p._id.toString(), p);
        for (const p of categoryProducts) allProductsMap.set(p._id.toString(), p);

        products = Array.from(allProductsMap.values());
      }
    } else {
      products = await PRODUCT.find({ isActive: true }).lean();
    }

    const formattedProducts = products.map(product => ({
      productID: product._id,
      inStock: product.stock > 0,
      ...product
    }));

    res.status(200).json({ success: true, data: formattedProducts });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getCategories = async (req, res) => {
  try {
    const categories = await PRODUCT.aggregate([
      { $match: { isActive: true } },
      {
        $group: {
          _id: "$category",
          no_of_items: { $sum: 1 },
          img_link: { $first: { $arrayElemAt: ["$images", 0] } },
        },
      },
      {
        $project: {
          _id: 0,
          Categoryname: "$_id",
          no_of_items: 1,
          img_link: { $ifNull: ["$img_link", ""] },
        },
      },
    ]);

    return res.status(200).json({ success: true, categories });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};