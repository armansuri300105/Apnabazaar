import { useState } from "react";
import { updateProjectStatus } from "../../API/product";
import Swal from "sweetalert2";

const escapeHtml = (str = "") =>
  String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const renderSafeMarkdown = (text = "") =>
  escapeHtml(text)
    .replace(/\*\*(.*?)\*\*/g, "<b>$1</b>")
    .replace(/\*(.*?)\*/g, "<i>$1</i>")
    .replace(/\n/g, "<br/>");

const ProductDetail = ({ product, setView, refetch }) => {
  const [loader, setLoader] = useState(false);
  const [approveLoading, setApproveLoading] = useState(false);
  if (!product) return null;

  const handleStatusUpdate = async (status, successMessage, setBusy) => {
    setBusy(true);
    try {
      const res = await updateProjectStatus({ product_id: product._id, status });
      if (res?.data?.success) {
        Swal.fire({
          icon: "success",
          title: "Success!",
          text: successMessage,
          timer: 2000,
          showConfirmButton: false,
        });
        refetch?.();
        setView(false);
      } else {
        Swal.fire({ icon: "error", title: "Error", text: res?.data?.message || "Update failed" });
      }
    } catch (err) {
      Swal.fire({ icon: "error", title: "Error", text: err.message || "Request failed" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black/40 backdrop-blur-sm z-50">
      <div className="bg-white rounded-2xl shadow-xl w-[90%] md:w-[600px] p-6 relative h-[80vh] overflow-y-scroll">
        <button
          onClick={() => setView(false)}
          className="absolute top-3 right-3 text-gray-600 hover:text-red-500 text-xl font-bold"
        >
          ✕
        </button>

        <div className="flex gap-2 overflow-x-auto mb-4 mt-[40px]">
          {product.images && product.images.length > 0 ? (
            product.images.map((img, idx) => (
              <img
                key={img || idx}
                src={img}
                alt={`Product ${idx}`}
                loading="lazy"
                className="h-32 w-32 object-cover rounded-lg border"
              />
            ))
          ) : (
            <div className="text-gray-500 italic">No images available</div>
          )}
        </div>

        <div className="space-y-2">
          <h2 className="text-2xl font-semibold text-gray-800">{product.name}</h2>
          <p className="text-gray-700">
            <span className="font-semibold">Price:</span> ₹{Number(product.price || 0).toFixed(2)}
          </p>
          <p className="text-gray-700">
            <span className="font-semibold">Stock:</span> {product.stock}
          </p>
          <p className="text-gray-700">
            <span className="font-semibold">Status:</span>{" "}
            <span
              className={`px-2 py-1 rounded text-white text-sm ${
                product.status === "Approved"
                  ? "bg-green-600"
                  : product.status === "reject" || product.status === "Rejected" || product.status === "Deleted"
                  ? "bg-red-600"
                  : "bg-gray-500"
              }`}
            >
              {product.status}
            </span>
          </p>
          <p className="text-gray-700">
            <span className="font-semibold">Active:</span>{" "}
            {product.isActive ? (
              <span className="text-green-600 font-medium">Yes</span>
            ) : (
              <span className="text-red-600 font-medium">No</span>
            )}
          </p>
          <div className="text-gray-700">
            <span className="font-bold text-xl">Description:</span>{" "}
            <div
              style={{ whiteSpace: "pre-line" }}
              dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(product?.description || "") }}
            />
          </div>
        </div>

        {product.status === "Pending" && (
          <div className="flex justify-end gap-4 mt-6">
            <button
              disabled={loader || approveLoading}
              onClick={() => handleStatusUpdate("reject", "Product is Rejected", setLoader)}
              className="bg-red-500 hover:bg-red-600 text-white px-4 py-2 rounded-lg disabled:opacity-50"
            >
              {loader ? "Updating.." : "Reject"}
            </button>
            <button
              disabled={loader || approveLoading}
              onClick={() => handleStatusUpdate("Approved", "Product Approved Successfully", setApproveLoading)}
              className="bg-green-500 hover:bg-green-600 text-white px-4 py-2 rounded-lg disabled:opacity-50"
            >
              {approveLoading ? "Updating..." : "Approve"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default ProductDetail;
