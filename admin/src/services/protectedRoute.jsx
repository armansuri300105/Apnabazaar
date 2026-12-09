import { useContext } from "react";
import { Navigate } from "react-router-dom";
import { CartProductContext } from "./context";
import LoadingSpinner from "../Components/LoadingSpinner";

export default function ProtectedRoute({ children }) {
  const { checkAuth, isLoading, initialLoadComplete } = useContext(CartProductContext);

  if (isLoading || !initialLoadComplete) {
    return <LoadingSpinner />;
  }

  if (!checkAuth && initialLoadComplete) {
    return <Navigate to="/signin" replace />;
  }

  return children;
}
