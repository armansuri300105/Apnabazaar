import { useState } from "react";
import { useDropzone } from "react-dropzone";
import axios from "axios";
import { addproduct, editProduct } from "../../API/product";
import Swal from "sweetalert2";
import "./products.css";

const CLOUDINARY_UPLOAD_PRESET = "ecommerce";
const CLOUDINARY_CLOUD_NAME = "do9m8kc0b";
const CLOUDINARY_URL = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`;

const CATEGORIES = [
  "Groceries & Staples",
  "Fruits & Vegetables",
  "Dairy & Bakery",
  "Snacks & Beverages",
  "Personal Care",
  "Home & Cleaning Essentials",
  "Packaged Foods",
  "Baby & Kids Care",
  "Stationery & Household Items",
  "Meat, Fish & Frozen Foods",
  "Dry Fruits",
];

const EMPTY_PRODUCT = {
  name: "",
  price: "",
  vendor: "",
  stock: "",
  category: "",
  description: "",
  images: [],
};

const AddProductForm = ({ setAddProduct, refetch, mode, product, setProduct }) => {
  const [block, setBlock] = useState(false);
  const [uploading, setUploading] = useState(false);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setProduct((prev) => ({ ...prev, [name]: value }));
  };

  const onDrop = async (acceptedFiles) => {
    setUploading(true);
    try {
      const uploadedImages = await Promise.all(
        acceptedFiles.map(async (file) => {
          const formData = new FormData();
          formData.append("file", file);
          formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
          const res = await axios.post(CLOUDINARY_URL, formData);
          return res.data.secure_url;
        })
      );

      setProduct((prev) => ({
        ...prev,
        images: [...(prev.images || []), ...uploadedImages],
      }));
    } catch (err) {
      console.error("Cloudinary upload error:", err);
      Swal.fire({ icon: "error", title: "Upload Failed", text: "Could not upload image(s)." });
    } finally {
      setUploading(false);
    }
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: true,
    accept: { "image/*": [] },
  });

  const validateProduct = () => {
    if (!product.name?.trim()) return "Product Name is required";
    if (!product.price || Number(product.price) <= 0) return "Price must be greater than 0";
    if (product.stock === "" || Number(product.stock) < 0) return "Stock cannot be negative";
    if (!product.category) return "Please select a category";
    if (!product.description?.trim()) return "Description is required";
    if (!product.images?.length) return "Please upload at least one image";
    return null;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const validationError = validateProduct();
    if (validationError) {
      Swal.fire({ icon: "error", title: "Error", text: validationError });
      return;
    }

    setBlock(true);
    const isEdit = mode !== "add";
    try {
      const res = isEdit ? await editProduct(product) : await addproduct(product);
      if (res?.data?.success) {
        Swal.fire({
          icon: "success",
          title: "Success!",
          text: isEdit ? "Product updated successfully" : "Product added successfully",
          timer: 2000,
          showConfirmButton: false,
        });
        refetch?.();
        setProduct(EMPTY_PRODUCT);
        if (isEdit) setAddProduct(false);
      } else {
        Swal.fire({
          icon: "error",
          title: "Oops...",
          text: res?.data?.message || "Something went wrong!",
          timer: 2000,
          showConfirmButton: false,
        });
      }
    } catch (err) {
      Swal.fire({
        icon: "error",
        title: "Error",
        text: err.message || "Server error",
      });
    } finally {
      setBlock(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto bg-white shadow-md rounded-xl p-6 mt-[30px] mb-[30px]">
      <h2 className="text-lg font-semibold mb-4">
        {mode === "add" ? "Add New Product" : "Edit Product"}
      </h2>
      <form onSubmit={handleSubmit} className="addproduct-form grid grid-cols-1 md:grid-cols-2 gap-4">
        <input
          type="text"
          name="name"
          placeholder="Product Name"
          value={product.name}
          onChange={handleChange}
          className="border rounded-md px-3 py-2 focus:outline-none focus:ring w-full"
        />

        <input
          type="number"
          name="price"
          placeholder="Price"
          value={product.price}
          onChange={handleChange}
          className="border rounded-md px-3 py-2 focus:outline-none focus:ring w-full"
        />

        <input
          type="number"
          name="stock"
          placeholder="Stock"
          value={product.stock}
          onChange={handleChange}
          className="border rounded-md px-3 py-2 focus:outline-none focus:ring w-full"
        />

        <select
          name="category"
          value={product.category}
          onChange={handleChange}
          className="border rounded-md px-3 py-2 focus:outline-none focus:ring w-full"
        >
          <option value="">Select Category</option>
          {CATEGORIES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>

        <div
          {...getRootProps()}
          className={`col-span-2 border-2 border-dashed rounded-md p-6 flex flex-col items-center justify-center cursor-pointer ${
            isDragActive ? "border-indigo-500 bg-indigo-50" : "border-gray-300"
          }`}
        >
          <input {...getInputProps()} />
          <p className="text-gray-600 text-sm">
            {uploading
              ? "Uploading..."
              : isDragActive
              ? "Drop the files here..."
              : "Drag & drop product images here, or click to select files"}
          </p>
        </div>

        <div className="col-span-2 flex gap-3 flex-wrap">
          {product.images?.map((url, idx) => (
            <div key={url || idx} className="w-20 h-20 relative border rounded-md overflow-hidden">
              <img src={url} alt={`uploaded-${idx}`} className="w-full h-full object-cover" />
            </div>
          ))}
        </div>

        <textarea
          name="description"
          placeholder="Product Description (use **bold** or *italic*)"
          value={product.description}
          onChange={handleChange}
          className="col-span-2 border rounded-md px-3 py-2 focus:outline-none focus:ring w-full"
          rows="3"
        />

        <div className="col-span-2 flex gap-3 mt-2">
          <button
            disabled={block || uploading}
            type="submit"
            className="bg-black text-white px-4 py-2 rounded-md hover:bg-gray-800 disabled:cursor-not-allowed"
          >
            {block ? "Loading..." : mode === "add" ? "Add Product" : "Edit Product"}
          </button>
          <button
            onClick={() => setAddProduct(false)}
            type="button"
            className="border px-4 py-2 rounded-md hover:bg-gray-100"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
};

export default AddProductForm;
