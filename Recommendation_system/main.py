import asyncio
import datetime
from contextlib import asynccontextmanager
from decimal import Decimal

import numpy as np
import pandas as pd
from bson import ObjectId
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.responses import RedirectResponse

from recommendation import (
    collaborative_filtering_recommendations,
    content_based_recommendations_improved,
    get_als_recommendations,
    get_closest_match,
    hybrid_recommendation_system,
    making_data,
    rating_based_recommendation_system,
    train_als_model,
)

# Global state for pretrained ALS model
als_model = None
als_user_encoder = None
als_item_encoder = None
als_interactions = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Train ALS model once at startup."""
    global als_model, als_user_encoder, als_item_encoder, als_interactions
    try:
        _, df_user = await asyncio.to_thread(making_data)
        als_model, als_user_encoder, als_item_encoder, als_interactions = await asyncio.to_thread(
            train_als_model, df_user
        )
    except Exception as e:
        print(f"Error training ALS model at startup: {e}")
    yield


app = FastAPI(lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:5174",
        "https://apnabzaar.netlify.app",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class RecommendRequest(BaseModel):
    item_name: str
    user_id: str | None = None
    top_n: int = 20


class UserRecommendRequest(BaseModel):
    user_id: str
    top_n: int = 20


@app.get("/", tags=["default"])
async def index():
    return RedirectResponse(url="/docs")


@app.get("/health", tags=["default"])
async def health():
    return JSONResponse(
        content={
            "status": "ok",
            "service": "recommendation",
            "als_loaded": als_model is not None,
        }
    )


def making_data_endpoint():
    return making_data()


def make_serializable(obj):
    """Recursively convert obj into JSON-serializable Python primitives."""
    if isinstance(obj, pd.DataFrame):
        return make_serializable(
            obj.where(pd.notnull(obj), None).to_dict(orient="records")
        )
    if isinstance(obj, pd.Series):
        return make_serializable(obj.tolist())
    if isinstance(obj, ObjectId):
        return str(obj)
    if isinstance(obj, (datetime.datetime, datetime.date, datetime.time, pd.Timestamp)):
        try:
            return obj.isoformat()
        except Exception:
            return str(obj)
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.floating,)):
        if np.isnan(obj) or np.isinf(obj):
            return None
        return float(obj)
    if isinstance(obj, np.ndarray):
        return make_serializable(obj.tolist())
    if isinstance(obj, Decimal):
        return float(obj)
    if isinstance(obj, float):
        if np.isnan(obj) or np.isinf(obj):
            return None
        return obj
    if isinstance(obj, dict):
        return {k: make_serializable(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [make_serializable(v) for v in obj]
    return obj


@app.post("/main", response_class=JSONResponse)
async def main_page(request: Request):
    df_product, _ = await asyncio.to_thread(making_data_endpoint)
    top_products = rating_based_recommendation_system(df_product)
    recs = make_serializable(top_products)
    return JSONResponse(content={"Top_rated_products": recs})


@app.post("/als-recommend", response_class=JSONResponse)
async def als_recommend(user_id: str, top_n: int = 10):
    try:
        df_product, df_user = await asyncio.to_thread(making_data_endpoint)
        if df_product.empty:
            return JSONResponse(content={"recommendations": [], "count": 0, "method": "als"})

        if als_model is None:
            top_products = df_product.sort_values("rating", ascending=False).head(top_n)
            recs = make_serializable(top_products)
            return JSONResponse(content={"recommendations": recs, "method": "fallback_popular"})

        if df_user.empty or user_id not in df_user["user_id"].values:
            return JSONResponse(content={"error": "User not found", "user_id": user_id}, status_code=404)

        recommended_product_ids = await asyncio.to_thread(
            get_als_recommendations,
            user_id,
            als_model,
            als_user_encoder,
            als_item_encoder,
            als_interactions,
            top_n,
        )

        if not recommended_product_ids:
            top_products = df_product.sort_values("rating", ascending=False).head(top_n)
            recs = make_serializable(top_products)
            return JSONResponse(content={"recommendations": recs, "method": "fallback_popular"})

        # Preserve ALS ranking order
        product_lookup = df_product.drop_duplicates(subset=["productID"]).set_index("productID")
        valid_ids = [pid for pid in recommended_product_ids if pid in product_lookup.index]
        ordered_df = product_lookup.loc[valid_ids].reset_index() if valid_ids else pd.DataFrame()
        recs = make_serializable(ordered_df)

        return JSONResponse(content={"recommendations": recs, "count": len(recs), "method": "als"})
    except Exception as e:
        return JSONResponse(content={"error": f"An error occurred: {str(e)}"}, status_code=500)


@app.post("/user-recommend")
async def user_recommend(req: UserRecommendRequest):
    try:
        user_id = req.user_id
        top_n = req.top_n

        df_products, df_user = await asyncio.to_thread(making_data_endpoint)
        if df_user.empty or user_id not in df_user["user_id"].values:
            return JSONResponse(
                content={
                    "success": False,
                    "error": "User not found",
                    "user_id": user_id,
                    "message": "This user has no interaction history in our system.",
                }
            )

        recommendations = await asyncio.to_thread(
            collaborative_filtering_recommendations,
            df_user,
            df_products,
            user_id,
            top_n,
            True,
        )

        if recommendations.empty:
            if df_products.empty:
                return JSONResponse(content={"recommendations": [], "count": 0, "method": "fallback_popular"})

            user_product_ids = df_user[df_user["user_id"] == user_id]["productID"].unique()
            available_products = df_products[~df_products["productID"].isin(user_product_ids)].copy()
            available_products["stock_num"] = pd.to_numeric(available_products["stock"], errors="coerce").fillna(0)

            fallback_recs = (
                available_products[available_products["stock_num"] > 0]
                .sort_values(by=["rating", "reviews"], ascending=[False, False])
                .head(top_n)
            )
            if fallback_recs.empty:
                fallback_recs = df_products.sort_values(
                    by=["rating", "reviews"], ascending=[False, False]
                ).head(top_n)

            recs = make_serializable(fallback_recs.drop(columns=["stock_num"], errors="ignore"))
            return JSONResponse(
                content={
                    "recommendations": recs,
                    "count": len(recs),
                    "method": "fallback_popular",
                    "message": "Showing popular products (insufficient user similarity data)",
                }
            )

        recs = make_serializable(recommendations)
        return JSONResponse(
            content={
                "success": True,
                "recommendations": recs,
                "count": len(recs),
                "method": "collaborative_filtering",
                "message": "Personalized recommendations based on users with similar preferences",
            }
        )
    except Exception as e:
        return JSONResponse(
            content={
                "error": "Internal server error",
                "message": f"An error occurred while generating recommendations: {str(e)}",
            },
            status_code=500,
        )


@app.post("/recommend")
async def recommend(req: RecommendRequest):
    try:
        item_name = req.item_name
        user_id = req.user_id
        top_n = req.top_n or 10

        df_products, df_user = await asyncio.to_thread(making_data_endpoint)
        if df_products.empty:
            return JSONResponse(content={"recommendations": []})

        corrected_item_name = get_closest_match(item_name, df_products["name"].tolist())

        if user_id and not df_user.empty and user_id in df_user["user_id"].values:
            recommendations = await asyncio.to_thread(
                hybrid_recommendation_system,
                df_products,
                df_user,
                user_id,
                corrected_item_name,
                top_n,
            )
        else:
            recommendations = await asyncio.to_thread(
                content_based_recommendations_improved,
                df_products,
                corrected_item_name,
                top_n,
            )

        recs_json_serializable = make_serializable(recommendations)
        return JSONResponse(content={"recommendations": recs_json_serializable})
    except Exception as e:
        return JSONResponse(content={"error": f"An error occurred: {str(e)}"}, status_code=500)
