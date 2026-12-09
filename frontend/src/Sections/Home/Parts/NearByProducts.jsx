import { ProductShow } from "../Components/productshow";
import { getProducts } from "../../../../API/api";
import { useQuery } from "@tanstack/react-query";
import FavoritesSkeleton from "../../User/Profile/Skeletons/favoritesSkeleton";
import { recommendedProducts } from "../../../../API/ml";
import { CartProductContext } from "../../../services/context";
import { useContext } from "react";

export const NearByProducts = () => {
    const { user, userLocation } = useContext(CartProductContext);

    const { data, isLoading: prdLoading } = useQuery({
        queryKey: ["recommendedPrd", user?._id],
        queryFn: () => recommendedProducts(user?._id),
        select: (res) => res?.data || [],
        enabled: !!user
    });

    const { data: allProducts = [], isLoading: allLoading } = useQuery({
        queryKey: ["products"],
        queryFn: getProducts,
        select: (res) => res?.data?.products || []
    });

    if (prdLoading || allLoading) {
        return <FavoritesSkeleton />;
    }

    const recommendedProduct = data?.success ? data?.recommendations || [] : [];
    const productsToShow = (!user || recommendedProduct.length === 0)
        ? allProducts.slice(0, 10)
        : recommendedProduct;

    const displayedProducts = [...productsToShow].reverse().slice(0, 5);

    return (
        <div id="nearby-products" className="bg-white mb-[30px] relative flex flex-col items-center">
            <div className="feature-products w-[1200px]">
                <div className="flex justify-center text-[26.5px] mt-[10px] mb-[14px] font-[500]">
                    Products Nearby {userLocation}
                </div>
                <div className="w-full mt-8 flex gap-4 flex-wrap justify-center">
                    {displayedProducts.map((product) => (
                        <ProductShow key={product._id || product.productID} product={product} />
                    ))}
                </div>
            </div>
        </div>
    );
};
