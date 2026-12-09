// Main Admin Panel Application
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { GoogleOAuthProvider } from "@react-oauth/google";
import { useQuery } from "@tanstack/react-query";
import { authCheck } from "../API/product";
import { CartProductContext } from "./services/context";
import ProtectedRoute from "./services/protectedRoute";
import Sidebar from "./Components/SideBar";
import LoadingSpinner from "./Components/LoadingSpinner";

const Dashboard = lazy(() => import("./Components/Dashbord"));
const Products = lazy(() => import("./Components/Products"));
const Orders = lazy(() => import("./Components/Orders"));
const Vendors = lazy(() => import("./Components/Vendors"));
const Users = lazy(() => import("./Components/Users"));
const SigninForm = lazy(() => import("./Components/Signin"));
const SignupForm = lazy(() => import("./Components/SignUp"));

const GOOGLE_CLIENT_ID =
  import.meta.env.VITE_GOOGLE_CLIENT_ID ||
  "316084868865-6cm9ag49f38mgqp25ttja2i61cbjbl6l.apps.googleusercontent.com";

const GoogleAuthWrapper = ({ children }) => (
  <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
    {children}
  </GoogleOAuthProvider>
);

export const App = () => {
  const [checkAuth, setCheckAuth] = useState(false);
  const [initialLoadComplete, setInitialLoadComplete] = useState(false);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["authcheck"],
    queryFn: authCheck,
    select: (res) => res?.data || null,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const location = useLocation();
  const isSignupPage = ["/signup", "/signin"].includes(location.pathname);

  useEffect(() => {
    if (!isLoading) {
      setCheckAuth(!!data?.isAuthenticate);
      setInitialLoadComplete(true);
    }
  }, [data, isLoading]);

  const contextValue = useMemo(
    () => ({
      user: data?.user,
      isLoading,
      checkAuth,
      setCheckAuth,
      initialLoadComplete,
      refetchAuth: refetch,
    }),
    [data?.user, isLoading, checkAuth, initialLoadComplete, refetch]
  );

  if (isLoading && !initialLoadComplete) {
    return <LoadingSpinner />;
  }

  if (error && !checkAuth && !isSignupPage && initialLoadComplete) {
    return <Navigate to="/signin" replace />;
  }

  return (
    <CartProductContext.Provider value={contextValue}>
      <div className="flex min-h-screen">
        {!isSignupPage && checkAuth && (
          <div>
            <Sidebar />
          </div>
        )}
        <main className="flex-1 p-4 bg-gray-50">
          <Suspense fallback={<LoadingSpinner />}>
            <Routes>
              <Route
                path="/signup"
                element={
                  <GoogleAuthWrapper>
                    <SignupForm setCheckAuth={setCheckAuth} />
                  </GoogleAuthWrapper>
                }
              />
              <Route
                path="/signin"
                element={
                  <GoogleAuthWrapper>
                    <SigninForm setCheckAuth={setCheckAuth} />
                  </GoogleAuthWrapper>
                }
              />

              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <Dashboard />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/products"
                element={
                  <ProtectedRoute>
                    <Products />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/orders"
                element={
                  <ProtectedRoute>
                    <Orders />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/vendors"
                element={
                  <ProtectedRoute>
                    <Vendors />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/users"
                element={
                  <ProtectedRoute>
                    <Users />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </main>
      </div>
    </CartProductContext.Provider>
  );
};

export default App;
