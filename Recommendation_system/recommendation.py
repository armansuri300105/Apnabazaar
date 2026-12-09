import os
import threading
import time

import numpy as np
import pandas as pd
from dotenv import load_dotenv
from fuzzywuzzy import process
from implicit.als import AlternatingLeastSquares
from pymongo import MongoClient
from scipy.sparse import coo_matrix, csr_matrix
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from sklearn.preprocessing import LabelEncoder, normalize

load_dotenv()

CACHE_TTL_SECONDS = int(os.environ.get("RECOMMENDER_CACHE_TTL", "300"))
_cache_lock = threading.Lock()
_data_cache = {
    "timestamp": 0.0,
    "df_products": None,
    "df_user": None,
    "tfidf_bundle": None,
}

PRODUCT_COLS = [
    "productID",
    "name",
    "price",
    "category",
    "description",
    "images",
    "stock",
    "rating",
    "reviews",
    "createdAt",
    "updatedAt",
    "isActive",
]
USER_COLS = ["user_id", "productID", "event", "Timestamp", "duration"]


def _get_mongo_uri():
    uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not uri:
        raise RuntimeError(
            "MONGODB_URI (or MONGO_URL) environment variable is required for Recommendation_system."
        )
    return uri


def _fetch_from_mongo():
    client = MongoClient(_get_mongo_uri(), serverSelectionTimeoutMS=5000)
    try:
        db = client["ECommerce"]
        products = list(
            db["products"].find(
                {"isActive": True},
                {
                    "name": 1,
                    "price": 1,
                    "category": 1,
                    "description": 1,
                    "images": 1,
                    "stock": 1,
                    "ratings": 1,
                    "reviews": 1,
                    "createdAt": 1,
                    "updatedAt": 1,
                    "isActive": 1,
                },
            )
        )
        users = list(db["users"].find({}, {"history": 1, "orders": 1}))
        orders = list(db["orders"].find({}, {"items": 1, "createdAt": 1}))
    finally:
        client.close()

    orders_dict = {str(order["_id"]): order for order in orders}

    product_data = []
    for p in products:
        ratings_obj = p.get("ratings")
        if isinstance(ratings_obj, dict):
            rating_val = float(ratings_obj.get("average") or 0)
            reviews_count = int(ratings_obj.get("count") or len(p.get("reviews") or []))
        else:
            rating_val = float(p.get("rating") or 0)
            reviews_val = p.get("reviews", 0)
            reviews_count = len(reviews_val) if isinstance(reviews_val, list) else int(reviews_val or 0)

        product_data.append(
            {
                "productID": str(p["_id"]),
                "name": p.get("name", ""),
                "price": p.get("price", 0),
                "category": p.get("category", ""),
                "description": p.get("description", ""),
                "images": p.get("images", []),
                "stock": p.get("stock", 0),
                "rating": rating_val,
                "reviews": reviews_count,
                "createdAt": p.get("createdAt", ""),
                "updatedAt": p.get("updatedAt", ""),
                "isActive": p.get("isActive", True),
            }
        )

    user_data = []
    for u in users:
        user_id = str(u["_id"])
        for history in u.get("history") or []:
            event_obj = history.get("event", {})
            if isinstance(event_obj, dict):
                event_type = event_obj.get("type", "Not Found")
            else:
                event_type = str(event_obj) if event_obj else "Not Found"

            duration_ms = history.get("duration") or 0
            user_data.append(
                {
                    "user_id": user_id,
                    "productID": str(history.get("productID") or history.get("productId") or ""),
                    "event": event_type,
                    "Timestamp": history.get("time", ""),
                    "duration": duration_ms / 1000,
                }
            )

        for oid in u.get("orders") or []:
            order = orders_dict.get(str(oid))
            if not order:
                continue
            order_date = order.get("createdAt", "")
            for item in order.get("items") or []:
                product_id = str(item.get("product", ""))
                if product_id:
                    user_data.append(
                        {
                            "user_id": user_id,
                            "productID": product_id,
                            "event": "purchase",
                            "Timestamp": order_date,
                            "duration": 0,
                        }
                    )

    df_products = pd.DataFrame(product_data, columns=PRODUCT_COLS)
    df_user = pd.DataFrame(user_data, columns=USER_COLS)
    return df_products, df_user


def _build_tfidf_bundle(df_products: pd.DataFrame):
    if df_products.empty:
        return None

    df = df_products.reset_index(drop=True)
    name_text = df["name"].fillna("").astype(str)
    desc_text = df["description"].fillna("").astype(str)
    cat_text = df["category"].fillna("").astype(str)

    name_tfidf = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 6)).fit_transform(name_text)
    desc_tfidf = TfidfVectorizer(stop_words="english", ngram_range=(1, 2)).fit_transform(desc_text)
    cat_tfidf = TfidfVectorizer().fit_transform(cat_text)

    prices = pd.to_numeric(df["price"], errors="coerce").fillna(0.0).values
    price_range = float(prices.max() - prices.min()) + 1e-9

    name_to_pos = {}
    for pos, name in enumerate(name_text):
        name_to_pos.setdefault(name, pos)

    return {
        "df": df,
        "name_lower": name_text.str.lower().tolist(),
        "name_tfidf": name_tfidf,
        "desc_tfidf": desc_tfidf,
        "cat_tfidf": cat_tfidf,
        "prices": prices,
        "price_range": price_range,
        "name_to_pos": name_to_pos,
    }


def making_data(force_refresh: bool = False):
    now = time.monotonic()
    with _cache_lock:
        if (
            not force_refresh
            and _data_cache["df_products"] is not None
            and (now - _data_cache["timestamp"]) < CACHE_TTL_SECONDS
        ):
            return _data_cache["df_products"], _data_cache["df_user"]

    df_products, df_user = _fetch_from_mongo()
    tfidf_bundle = _build_tfidf_bundle(df_products)

    with _cache_lock:
        _data_cache["timestamp"] = time.monotonic()
        _data_cache["df_products"] = df_products
        _data_cache["df_user"] = df_user
        _data_cache["tfidf_bundle"] = tfidf_bundle

    return df_products, df_user


def _get_tfidf_bundle(df: pd.DataFrame):
    with _cache_lock:
        bundle = _data_cache.get("tfidf_bundle")
        cached_df = _data_cache.get("df_products")
        if bundle is not None and cached_df is df:
            return bundle
    return _build_tfidf_bundle(df)


def get_complementary_keywords(item_name):
    """Map products to complementary items for better recommendations"""
    item_lower = (item_name or "").lower()

    complementary_map = {
        "butter": ["bread", "toast", "jam", "margarine", "cheese", "milk"],
        "bread": ["butter", "jam", "cheese", "peanut", "sandwich", "spread"],
        "milk": ["cereal", "coffee", "tea", "cookies", "chocolate", "bread"],
        "coffee": ["milk", "sugar", "cream", "tea", "biscuit", "cookie"],
        "tea": ["milk", "sugar", "biscuit", "cookie", "honey", "lemon"],
        "rice": ["dal", "lentil", "curry", "oil", "spice", "beans"],
        "pasta": ["sauce", "tomato", "cheese", "oil", "garlic", "basil"],
        "chicken": ["rice", "spice", "oil", "sauce", "bread", "vegetables"],
        "egg": ["bread", "butter", "cheese", "milk", "bacon", "toast"],
        "cheese": ["bread", "butter", "milk", "cracker", "wine", "pasta"],
        "yogurt": ["honey", "granola", "fruit", "cereal", "berries"],
        "potato": ["onion", "oil", "spice", "butter", "cheese", "cream"],
        "tomato": ["onion", "garlic", "pasta", "sauce", "basil", "oil"],
        "oil": ["spice", "garlic", "onion", "rice", "pasta", "cooking"],
        "sugar": ["flour", "butter", "milk", "egg", "vanilla", "baking"],
        "flour": ["sugar", "butter", "egg", "milk", "yeast", "baking"],
    }

    for key, complements in complementary_map.items():
        if key in item_lower:
            return complements
    return []


def content_based_recommendations_improved(df, item_name, top_n=10, weights=None, verbose=False):
    if df.empty or not item_name:
        return pd.DataFrame()

    if weights is None:
        weights = {"name": 0.3, "desc": 0.15, "category": 0.25, "price": 0.1, "complementary": 0.2}

    bundle = _get_tfidf_bundle(df)
    if bundle is None or item_name not in bundle["name_to_pos"]:
        if verbose:
            print(f"Item '{item_name}' not found.")
        return pd.DataFrame()

    item_idx = bundle["name_to_pos"][item_name]
    base_df = bundle["df"]

    name_sim = cosine_similarity(bundle["name_tfidf"][item_idx], bundle["name_tfidf"]).ravel()
    desc_sim = cosine_similarity(bundle["desc_tfidf"][item_idx], bundle["desc_tfidf"]).ravel()
    cat_sim = cosine_similarity(bundle["cat_tfidf"][item_idx], bundle["cat_tfidf"]).ravel()

    prices = bundle["prices"]
    price_sim = 1.0 - np.clip(np.abs(prices - prices[item_idx]) / bundle["price_range"], 0, 1)

    complementary_keywords = get_complementary_keywords(item_name)
    complementary_sim = np.zeros(len(base_df), dtype=float)
    if complementary_keywords:
        for i, name_lower in enumerate(bundle["name_lower"]):
            hits = sum(1 for kw in complementary_keywords if kw in name_lower)
            if hits:
                complementary_sim[i] = hits * 1.5
        max_comp = complementary_sim.max()
        if max_comp > 0:
            complementary_sim /= max_comp

    total_weight = sum(weights.values())
    w = {k: v / total_weight for k, v in weights.items()}

    final_score = (
        w["name"] * name_sim
        + w["desc"] * desc_sim
        + w["category"] * cat_sim
        + w["price"] * price_sim
        + w["complementary"] * complementary_sim
    )

    result_df = base_df.copy()
    result_df["score"] = final_score
    return result_df[result_df["name"] != item_name].sort_values("score", ascending=False).head(top_n)


def collaborative_filtering_recommendations(df_user, df_product, target_user_id, top_n=10, category_boost=True):
    if category_boost:
        return collaborative_filtering_category_aware(df_user, df_product, target_user_id, top_n)
    return collaborative_filtering_recommendations_event_weighted(df_user, df_product, target_user_id, top_n)


def collaborative_filtering_category_aware(df_user, df_product, target_user_id, top_n=10, category_weight=0.7):
    event_weights = {"purchase": 10.0, "add_to_cart": 3.0, "cart": 3.0, "view": 1.0, "Not Found": 0.5}

    if df_user.empty or target_user_id not in df_user["user_id"].values:
        return pd.DataFrame()

    try:
        target_user_history = df_user[df_user["user_id"] == target_user_id].copy()
        target_user_history["weight"] = target_user_history["event"].map(event_weights).fillna(0.5)

        target_with_categories = target_user_history.merge(
            df_product[["productID", "category"]],
            on="productID",
            how="left",
        )
        category_scores = target_with_categories.groupby("category")["weight"].sum().sort_values(ascending=False)
        preferred_categories = set(category_scores.index[:3])

        collab_recs = collaborative_filtering_recommendations_event_weighted(
            df_user, df_product, target_user_id, top_n=top_n * 3
        )
        if collab_recs.empty:
            return pd.DataFrame()

        same_category_recs = collab_recs[collab_recs["category"].isin(preferred_categories)]
        other_category_recs = collab_recs[~collab_recs["category"].isin(preferred_categories)]

        same_quota = int(top_n * category_weight)
        other_quota = top_n - same_quota

        primary = pd.concat(
            [
                same_category_recs.head(same_quota),
                other_category_recs.head(other_quota),
            ]
        ).drop_duplicates(subset=["productID"])

        # Backfill from remaining candidates if either bucket had fewer than quota
        if len(primary) < top_n:
            remaining = collab_recs[~collab_recs["productID"].isin(primary["productID"])]
            primary = pd.concat([primary, remaining]).head(top_n)

        return primary.head(top_n).reset_index(drop=True)
    except Exception as e:
        print(f"ERROR in category-aware collaborative filtering: {e}")
        return pd.DataFrame()


def collaborative_filtering_recommendations_event_weighted(df_user, df_product, target_user_id, top_n=10):
    """Sparse-matrix user-based collaborative filtering: O(U * I) for target user."""
    event_weights = {"purchase": 10.0, "add_to_cart": 3.0, "cart": 3.0, "view": 1.0, "Not Found": 0.5}

    if df_user.empty or df_product.empty or target_user_id not in df_user["user_id"].values:
        return pd.DataFrame()

    try:
        df_clean = df_user[df_user["productID"].notna() & (df_user["productID"] != "")].copy()
        if df_clean.empty:
            return pd.DataFrame()

        df_clean["weight"] = df_clean["event"].map(event_weights).fillna(0.5)
        agg = df_clean.groupby(["user_id", "productID"], as_index=False)["weight"].sum()

        user_cat = pd.Categorical(agg["user_id"])
        item_cat = pd.Categorical(agg["productID"])
        if len(user_cat.categories) < 2 or target_user_id not in user_cat.categories:
            return pd.DataFrame()

        target_idx = int(user_cat.categories.get_loc(target_user_id))
        user_item_csr = csr_matrix(
            (agg["weight"].astype(float).values, (user_cat.codes, item_cat.codes)),
            shape=(len(user_cat.categories), len(item_cat.categories)),
        )
        matrix_norm = normalize(user_item_csr, axis=1, norm="l2")

        # Compute similarity ONLY between target_idx and all other users (O(nnz) instead of O(U^2 * I))
        similarities = cosine_similarity(matrix_norm[target_idx], matrix_norm).ravel()
        similarities[target_idx] = -1.0  # exclude self

        top_user_indices = similarities.argsort()[::-1][:10]
        similar_users = [(int(idx), float(similarities[idx])) for idx in top_user_indices if similarities[idx] > 0]
        if not similar_users:
            return pd.DataFrame()

        target_item_indices = set(user_item_csr[target_idx].indices)
        recommended_scores = {}

        for u_idx, sim in similar_users:
            row = user_item_csr[u_idx]
            for item_col, weight_val in zip(row.indices, row.data):
                if item_col not in target_item_indices:
                    recommended_scores[item_col] = recommended_scores.get(item_col, 0.0) + sim * float(weight_val)

        if not recommended_scores:
            return pd.DataFrame()

        top_item_cols = sorted(recommended_scores.items(), key=lambda x: x[1], reverse=True)[:top_n]
        ordered_product_ids = [item_cat.categories[col] for col, _ in top_item_cols]

        product_lookup = df_product.drop_duplicates(subset=["productID"]).set_index("productID")
        valid_ids = [pid for pid in ordered_product_ids if pid in product_lookup.index]
        if not valid_ids:
            return pd.DataFrame()

        return product_lookup.loc[valid_ids].reset_index()
    except Exception as e:
        print(f"ERROR in Collaborative filtering: {e}")
        return pd.DataFrame()


def hybrid_recommendation_system(df_product, df_user, target_user_id, item_name, top_n=20):
    """Blend content-based (70%) and collaborative filtering (30%) recommendations."""
    try:
        content_recs = content_based_recommendations_improved(df_product, item_name, top_n=top_n)
        collab_recs = collaborative_filtering_recommendations_event_weighted(
            df_user, df_product, target_user_id, top_n=top_n
        )

        if content_recs.empty:
            return collab_recs.head(top_n)
        if collab_recs.empty:
            return content_recs.head(top_n)

        content_count = max(1, int(top_n * 0.7))
        primary_content = content_recs.head(content_count)
        remaining_collab = collab_recs[~collab_recs["productID"].isin(primary_content["productID"])]

        combined = pd.concat([primary_content, remaining_collab]).drop_duplicates(subset=["productID"])
        if len(combined) < top_n:
            extra_content = content_recs[~content_recs["productID"].isin(combined["productID"])]
            combined = pd.concat([combined, extra_content])

        return combined.head(top_n).reset_index(drop=True)
    except Exception as e:
        print(f"Hybrid recommendation error: {e}")
        return content_based_recommendations_improved(df_product, item_name, top_n)


def rating_based_recommendation_system(df: pd.DataFrame, top_n: int = 10):
    if df.empty or "rating" not in df.columns:
        return pd.DataFrame()
    return df.sort_values(by=["rating", "reviews"], ascending=[False, False]).head(top_n).reset_index(drop=True)


def get_closest_match(user_input, all_product_names):
    if not all_product_names or not user_input:
        return None
    result = process.extractOne(user_input, all_product_names)
    if not result:
        return None
    match, score = result[0], result[1]
    return match if score > 60 else None


def train_als_model(df_user=None):
    """Train ALS model and return model + encoders using (num_users, num_items) CSR convention."""
    if df_user is None:
        _, df_user = making_data()

    if df_user.empty:
        return None, None, None, None

    empty_mask = (
        df_user["productID"].isna()
        | (df_user["productID"] == "")
        | (df_user["productID"].astype(str).str.strip() == "")
    )
    df = df_user[~empty_mask].copy()
    if df.empty:
        return None, None, None, None

    event_weights = {"view": 1.0, "cart": 3.0, "add_to_cart": 3.0, "purchase": 50.0}
    df["weight"] = df["event"].map(event_weights).fillna(0.0).astype(float)

    agg = df.groupby(["user_id", "productID"])["weight"].sum().reset_index()
    agg["user_id"] = agg["user_id"].astype(str)
    agg["productID"] = agg["productID"].astype(str)

    user_encoder = LabelEncoder()
    item_encoder = LabelEncoder()
    agg["user_idx"] = user_encoder.fit_transform(agg["user_id"])
    agg["item_idx"] = item_encoder.fit_transform(agg["productID"])

    user_item_csr = coo_matrix(
        (agg["weight"].astype(float), (agg["user_idx"], agg["item_idx"])),
        shape=(len(user_encoder.classes_), len(item_encoder.classes_)),
    ).tocsr()

    model = AlternatingLeastSquares(factors=20, regularization=0.1, iterations=30, random_state=42)
    model.fit(user_item_csr)

    return model, user_encoder, item_encoder, user_item_csr


def als_recommendation(user_id, user_history=None):
    _, df = making_data()
    return train_als_model(df)


def get_top_popular_purchases(user_id, df, N=5):
    if df.empty:
        return []
    event_weights = {"view": 1.0, "cart": 3.0, "add_to_cart": 3.0, "purchase": 50.0}
    user_df = df[df["user_id"] == user_id].copy()
    if user_df.empty:
        return []
    if "weight" not in user_df.columns:
        user_df["weight"] = user_df["event"].map(event_weights).fillna(0.5)
    user_product_popularity = user_df.groupby("productID")["weight"].sum().sort_values(ascending=False)
    return user_product_popularity.index[:N].tolist()


def get_als_recommendations(user_id, model, user_encoder, item_encoder, user_item_interactions, N=10):
    if model is None or user_encoder is None:
        return []
    if user_id not in user_encoder.classes_:
        return []

    try:
        user_idx = int(user_encoder.transform([user_id])[0])
        user_items = user_item_interactions[user_idx]

        available_items = len(item_encoder.classes_) - user_items.nnz
        if available_items <= 0:
            return []

        recommended = model.recommend(
            userid=user_idx,
            user_items=user_items,
            N=min(N, available_items),
            filter_already_liked_items=True,
        )

        if isinstance(recommended, tuple) and len(recommended) == 2:
            item_indices = np.asarray(recommended[0])
        elif isinstance(recommended, (list, np.ndarray)):
            item_indices = np.asarray(recommended)
        else:
            return []

        if item_indices.size == 0:
            return []

        valid_mask = (item_indices >= 0) & (item_indices < len(item_encoder.classes_))
        valid_indices = item_indices[valid_mask]
        if len(valid_indices) == 0:
            return []

        return item_encoder.inverse_transform(valid_indices.astype(int)).tolist()
    except Exception as e:
        print(f"ALS error: {e}")
        return []


def combined_recommendations(user_id, model, user_encoder, item_encoder, interactions, df, N=10):
    half = max(1, N // 2)
    als_recs = get_als_recommendations(user_id, model, user_encoder, item_encoder, interactions, N=half)
    popular_recs = get_top_popular_purchases(user_id, df, N=N)
    combined = list(als_recs) + [item for item in popular_recs if item not in als_recs]
    return combined[:N]
