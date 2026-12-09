// This file creates the navigation bar that appears at the top of every page

import { lazy, Suspense, useContext, useState } from "react";
import { SearchBar } from "./components/SearchBar";
import { NavLink } from "react-router-dom";
import { BsCart3 } from "react-icons/bs";
import { IoMdClose, IoMdMenu } from "react-icons/io";
import "./navbar.css";
import { CartProductContext } from "../../services/context";
import LocationFetcher from "../location/locationFetcher.jsx";

const Cart = lazy(() => import("../Cart/cart"));

// Main navigation bar component
export const NavBar = () => {
  const [menu, setMenu] = useState(false);
  const { cartItems, items, checkAuth, cmenu, setCmenu, loadinguser, user } =
    useContext(CartProductContext);

  const handleMenu = () => {
    setMenu(false);
    setCmenu(false);
  };

  const Icon = menu ? IoMdClose : IoMdMenu;

  const handleCartMenu = () => {
    setCmenu(true);
  };

  return (
    <div
      className="navbar z-[1] fixed top-0 items-center right-0 left-0 flex justify-center shadow-sm backdrop-blur-md p-[20px]"
      style={{ backgroundColor: "color-mix(in oklab, #fff 60%, transparent)" }}
    >
      <nav className="navbar-section flex justify-around items-center w-[1200px]">
        {/* Website logo */}
        <div className="absolute bottom-0 left-[calc(50% - 70px)]">
          <LocationFetcher />
        </div>
        <div className="logo flex items-center">
          <div>
            <NavLink to="/">
              <div className="font-semibold">
                <img className="w-[150px] h-auto" width={150} height={40} src="/logo.webp" alt="ApnaBazaar" />
              </div>
            </NavLink>
          </div>
        </div>

        {/* Desktop navigation menu */}
        <ul className="options flex gap-8 justify-between cursor-pointer text-[20px]">
          <NavLink className="link [&.active>li]:font-bold" onClick={handleMenu} to="/">
            <li>Home</li>
          </NavLink>
          <NavLink className="link [&.active>li]:font-bold" onClick={handleMenu} to="/categories">
            <li>Categories</li>
          </NavLink>
          <NavLink className="link [&.active>li]:font-bold" onClick={handleMenu} to="/about">
            <li>About</li>
          </NavLink>
          <NavLink className="link [&.active>li]:font-bold" onClick={handleMenu} to="/contact">
            <li>Contact</li>
          </NavLink>
        </ul>

        {/* Mobile navigation menu - shows on small screens */}
        <ul
          className={`mobile-options hidden flex-col items-center text-[20px] gap-[14px] justify-between cursor-pointer overflow-hidden duration-300 ease-linear transition-all ${
            menu ? "h-[155px]" : "h-0"
          }`}
        >
          <NavLink className="link [&.active>li]:font-bold" onClick={handleMenu} to="/">
            <li>Home</li>
          </NavLink>
          <NavLink className="link [&.active>li]:font-bold" onClick={handleMenu} to="/categories">
            <li>Categories</li>
          </NavLink>
          <NavLink className="link [&.active>li]:font-bold" onClick={handleMenu} to="/about">
            <li>About</li>
          </NavLink>
          <NavLink className="link [&.active>li]:font-bold" onClick={handleMenu} to="/contact">
            <li>Contact</li>
          </NavLink>
        </ul>

        <SearchBar />

        <div className="icons flex gap-[15px] items-center">
          {loadinguser ? (
            <div className="w-[70px] h-[27px] bg-gray-200 animate-pulse rounded-md" />
          ) : checkAuth ? (
            <NavLink to="/profile">
              <div className="w-[40px] h-[40px] relative rounded-[50%] group">
                <img
                  className="cursor-pointer w-[40px] h-[40px] rounded-[50%]"
                  width={40}
                  height={40}
                  src="/profile.webp"
                  alt="Profile"
                />
                <div className="absolute top-[50px] w-fit hidden bg-black/70 backdrop-blur-sm group-hover:block">
                  <p className="text-white px-[5px] py-[2px] text-[11px]">Profile</p>
                </div>
              </div>
            </NavLink>
          ) : (
            <NavLink to="/signup">
              <button className="w-[70px] h-[27px] bg-black text-white rounded-md text-[12px] font-medium block">
                Sign Up
              </button>
            </NavLink>
          )}
          <div onClick={handleCartMenu} className="relative">
            <BsCart3 className="cart-icon text-2xl cursor-pointer" />
            {cartItems.length !== 0 && (
              <div className="w-[20px] h-[20px] rounded-[50%] bg-red-700 flex justify-center items-center p-[3px] absolute top-[-9px] right-[-9px]">
                <p className="text-white text-[11px]">{items}</p>
              </div>
            )}
          </div>
          <Icon onClick={() => setMenu(!menu)} className="menu-icon cursor-pointer hidden text-2xl font-medium" />
        </div>

        {user && !user?.isVerified && (
          <div className="email-verification-alert absolute left-0 bottom-[-30px] bg-green-500 p-[7px] w-full flex gap-[20px] justify-center">
            <p>Your Account is Not verified, Please verify for placing orders</p>
            <NavLink to="/user/send" className="text-blue-600 cursor-pointer">
              Verify Now
            </NavLink>
          </div>
        )}

        {cmenu && (
          <div className="absolute top-0 right-0 duration-300 ease-linear transition-transform translate-x-0">
            <Suspense fallback={null}>
              <Cart cmenu={cmenu} setCmenu={setCmenu} />
            </Suspense>
          </div>
        )}
      </nav>
    </div>
  );
};
