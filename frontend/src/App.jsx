// Main App component - Controls the overall structure and flow of the website

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Routes, Route, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { GoogleOAuthProvider } from "@react-oauth/google";

import { HomeBody } from "./Sections/Home/HomeBody";
import { NavBar } from "./Sections/Navbar/navbar";
import { FooterSection } from "./Sections/footer-section/Footer";
import Loading from "./Sections/Loading/loading";
import ScrollToTop from "./scrolltotop";
import SeoManager from "./seo/SeoManager";
import { CartProductContext } from "./services/context";
import { authCheck, userInteresctionDataServer } from "../API/api";

// Lazy-loaded route sections for code splitting
const CategoryBody = lazy(() =>
  import("./Sections/Category/Parts/Body").then((m) => ({ default: m.CategoryBody }))
);
const Story = lazy(() =>
  import("./Sections/About/Parts/Story").then((m) => ({ default: m.Story }))
);
const Stats = lazy(() =>
  import("./Sections/About/Parts/stats").then((m) => ({ default: m.Stats }))
);
const Mission = lazy(() =>
  import("./Sections/About/Parts/Mission").then((m) => ({ default: m.Mission }))
);
const MeetTeam = lazy(() =>
  import("./Sections/About/Parts/MeetTeam").then((m) => ({ default: m.MeetTeam }))
);
const ContactUs = lazy(() => import("./Sections/Contact/Parts/contact"));
const SignupForm = lazy(() => import("./Sections/User/SignUp"));
const SigninForm = lazy(() => import("./Sections/User/Signin"));
const Profile = lazy(() => import("./Sections/User/Profile/profile"));
const SendVerification = lazy(() => import("./Sections/User/sendVerification"));
const VerifyAccount = lazy(() => import("./Sections/User/verifyAccount"));
const ForgotPassword = lazy(() => import("./Sections/User/forgotPassword"));
const ResetPassword = lazy(() => import("./Sections/User/resetPassword"));
const Checkout = lazy(() => import("./Sections/Order/checkout"));
const ProductDetails = lazy(() => import("./Sections/Product/ProductDetails"));
const Orders = lazy(() => import("./Sections/Order/orders"));
const OrderPage = lazy(() => import("./Sections/Order/orderPage"));
const TrackOrder = lazy(() => import("./Sections/Order/trackOrder"));
const Search = lazy(() => import("./Sections/Product/search"));
const VendorForm = lazy(() => import("./Sections/Vendor/vendorForm"));
const VendorDashboard = lazy(() =>
  import("./Sections/Vendor/vendorDashboard").then((m) => ({ default: m.VendorDashboard }))
);

// Google sign-in configuration
const GOOGLE_CLIENT_ID = "316084868865-6cm9ag49f38mgqp25ttja2i61cbjbl6l.apps.googleusercontent.com";

const GoogleAuthWrapper = ({ children }) => (
  <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
    {children}
  </GoogleOAuthProvider>
);

const safeParseStorage = (key, fallback) => {
  try {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) : fallback;
  } catch {
    localStorage.removeItem(key);
    return fallback;
  }
};

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "https://apnabazaar-backend-3iwt.onrender.com";

// Main application component
const App = () => {
  const [cartItems, setCartItems] = useState(() => safeParseStorage("Cart", []));
  const [dataForMl, setDataForMl] = useState(() => safeParseStorage("interaction", {}));

  // Sync cart items to localStorage without requiring Cart drawer to stay mounted
  useEffect(() => {
    try {
      localStorage.setItem("Cart", JSON.stringify(cartItems));
    } catch {
      // Ignore storage quota errors
    }
  }, [cartItems]);

  // Check if user is logged in
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["authcheck"],
    queryFn: authCheck,
    select: (res) => res?.data || null,
  });

  useEffect(() => {
    setDataForMl((prev) => ({
      ...prev,
      user: data?.user?._id,
    }));
  }, [data?.user?._id]);

  const checkAuth = !!data?.isAuthenticate;
  const items = useMemo(
    () => cartItems.reduce((sum, item) => sum + (Number(item?.quantity) || 0), 0),
    [cartItems]
  );

  const [cmenu, setCmenu] = useState(false);
  const location = useLocation();
  const [userLocation, setUserLocation] = useState("");
  const isSignupPage =
    ["/signup", "/signin", "/checkout", "/vendor/dashboard", "/user/verify", "/user/forgotpassword"].includes(
      location.pathname
    ) ||
    location.pathname.startsWith("/user/verify/") ||
    location.pathname.startsWith("/checkout/order/") ||
    location.pathname.startsWith("/reset-password/");

  const dataForMlRef = useRef(dataForMl);
  dataForMlRef.current = dataForMl;
  const userIdRef = useRef(data?.user?._id);
  userIdRef.current = data?.user?._id;

  const flushInteractionData = async () => {
    const payload = dataForMlRef.current;
    if (!payload?.products?.length) return;

    try {
      await userInteresctionDataServer(payload);
      setDataForMl({ user: userIdRef.current, products: [], currentView: null });
      localStorage.removeItem("interaction");
    } catch (err) {
      console.error("Error sending interaction data:", err);
    }
  };

  useEffect(() => {
    if (dataForMl?.products?.length >= 10) {
      flushInteractionData();
    }
  }, [dataForMl?.products?.length]);

  useEffect(() => {
    const interval = setInterval(flushInteractionData, 5 * 60 * 1000);
    const handleBeforeUnload = () => {
      const payload = dataForMlRef.current;
      if (payload?.products?.length > 0 && userIdRef.current) {
        const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
        navigator.sendBeacon(`${API_BASE_URL}/api/user/interection`, blob);
        localStorage.removeItem("interaction");
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      clearInterval(interval);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, []);

  const contextValue = useMemo(
    () => ({
      cartItems,
      setCartItems,
      items,
      checkAuth,
      user: data?.user,
      cmenu,
      setCmenu,
      loadinguser: isLoading,
      dataForMl,
      setDataForMl,
      refetch,
      userLocation,
      setUserLocation,
    }),
    [cartItems, items, checkAuth, data?.user, cmenu, isLoading, dataForMl, refetch, userLocation]
  );

  return (
    <CartProductContext.Provider value={contextValue}>
      {!isSignupPage && <NavBar />}
      <SeoManager />
      <ScrollToTop />

      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<HomeBody />} />
          <Route path="/categories" element={<CategoryPage />} />
          <Route path="/categories/:catname" element={<CategoryPage />} />
          <Route path="/about" element={<About />} />
          <Route path="/contact" element={<ContactUs />} />
          <Route
            path="/signup"
            element={
              <GoogleAuthWrapper>
                <SignupForm />
              </GoogleAuthWrapper>
            }
          />
          <Route
            path="/signin"
            element={
              <GoogleAuthWrapper>
                <SigninForm />
              </GoogleAuthWrapper>
            }
          />
          <Route path="/profile" element={<Profile />} />
          <Route path="/checkout" element={<Checkout />} />
          <Route path="/orders" element={<Orders user={data?.user} />} />
          <Route path="productdetail/:Productid" element={<ProductDetails />} />
          <Route path="/vendor/form" element={<VendorForm />} />
          <Route path="/vendor/dashboard" element={<VendorDashboard />} />
          <Route path="/orders/:orderId" element={<TrackOrder />} />
          <Route path="/search/:text" element={<Search />} />
          <Route path="/user/send" element={<SendVerification />} />
          <Route path="/user/verify/:verificationcode" element={<VerifyAccount />} />
          <Route path="/user/forgotpassword" element={<ForgotPassword />} />
          <Route path="/checkout/order/:orderId" element={<OrderPage />} />
          <Route path="/reset-password/:verificationToken" element={<ResetPassword />} />
        </Routes>
      </Suspense>
      {!isSignupPage && <FooterSection />}
    </CartProductContext.Provider>
  );
};

function CategoryPage() {
  return (
    <div className="flex justify-center">
      <CategoryBody />
    </div>
  );
}

function About() {
  return (
    <div>
      <Story />
      <Stats />
      <Mission />
      <MeetTeam />
    </div>
  );
}

export default App;
