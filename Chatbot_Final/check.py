import asyncio
import os
from functools import lru_cache

import pandas as pd
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from langchain.text_splitter import RecursiveCharacterTextSplitter
from langchain_community.embeddings import SentenceTransformerEmbeddings
from langchain_community.vectorstores import FAISS
from langchain_core.prompts import PromptTemplate
from langchain_google_genai import ChatGoogleGenerativeAI
from pydantic import BaseModel
from pymongo import MongoClient

load_dotenv()


class ChatRequest(BaseModel):
    user_id: str | None = None
    question: str


app = FastAPI()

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

GOOGLE_API_KEY = os.environ.get("GOOGLE_API_KEY")
if GOOGLE_API_KEY:
    os.environ["GOOGLE_API_KEY"] = GOOGLE_API_KEY
MONGODB_URI = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")

PRODUCT_COLS = ["name", "category", "price", "description", "productID"]
ORDER_COLS = ["user_id", "orderID"]


def making_data():
    if not MONGODB_URI:
        return (
            pd.DataFrame(columns=PRODUCT_COLS),
            pd.DataFrame(columns=["user_id", "productID", "event", "Timestamp", "duration"]),
            pd.DataFrame(columns=ORDER_COLS),
        )

    client = MongoClient(MONGODB_URI, serverSelectionTimeoutMS=5000)
    try:
        db = client["ECommerce"]
        product_collection = db["products"]
        user_data_collection = db["users"]

        raw_products = list(
            product_collection.find(
                {"isActive": True},
                {"name": 1, "price": 1, "category": 1, "description": 1},
            )
        )
        raw_users = list(
            user_data_collection.find({}, {"orders": 1, "history": 1})
        )
    finally:
        client.close()

    product_data = [
        {
            "productID": str(p["_id"]),
            "name": p.get("name", ""),
            "price": p.get("price", 0),
            "category": p.get("category", ""),
            "description": p.get("description", ""),
        }
        for p in raw_products
    ]

    user_data = []
    order_data = []
    for u in raw_users:
        uid = str(u["_id"])
        for history in u.get("history") or []:
            event_obj = history.get("event") or {}
            event_type = event_obj.get("type", "Not Found") if isinstance(event_obj, dict) else str(event_obj)
            duration_ms = history.get("duration") or 0
            user_data.append(
                {
                    "user_id": uid,
                    "productID": str(history.get("productID") or history.get("productId") or ""),
                    "event": event_type,
                    "Timestamp": history.get("time", ""),
                    "duration": duration_ms / 1000,
                }
            )
        for order in u.get("orders") or []:
            order_data.append({"user_id": uid, "orderID": str(order)})

    df_products = pd.DataFrame(product_data, columns=PRODUCT_COLS)
    df_user = pd.DataFrame(
        user_data, columns=["user_id", "productID", "event", "Timestamp", "duration"]
    )
    df_orders = pd.DataFrame(order_data, columns=ORDER_COLS)

    return df_products, df_user, df_orders


products, users, orders = making_data()


def build_product_documents(df_products: pd.DataFrame):
    if df_products.empty:
        return []
    product_texts = [
        (
            f"Product Name: {row['name']} | Category: {row['category']} | "
            f"Price: Rs. {row['price']} | Product ID: {row['productID']} | "
            f"Description: {row['description']}"
        )
        for _, row in df_products.iterrows()
    ]
    splitter = RecursiveCharacterTextSplitter(chunk_size=800, chunk_overlap=100)
    return splitter.create_documents(product_texts)


embeddings = SentenceTransformerEmbeddings(model_name="all-MiniLM-L6-v2")

vector_store = None
try:
    vector_store = FAISS.load_local(
        "faiss_index", embeddings, allow_dangerous_deserialization=True
    )
except Exception:
    chunks = build_product_documents(products)
    if chunks:
        vector_store = FAISS.from_documents(chunks, embeddings)
        vector_store.save_local("faiss_index")

llm = (
    ChatGoogleGenerativeAI(model="gemini-2.5-flash", temperature=0.5)
    if GOOGLE_API_KEY
    else None
)

CHAT_PROMPT = PromptTemplate(
    template="""
You are a helpful chatbot for an e-commerce website called ApnaBazaar.
Use ONLY the information found in the provided context and user order list. Answer concisely in 1-2 lines.

If the context does not contain enough information to answer, reply exactly: "No data found".

Rules:
1. If the user requests a product recommendation, recommend up to 3 products that best match the user's needs using only product fields present in the context, including the product link:
https://apnabzaar.netlify.app/productdetail/product_id
Replace product_id with the Product ID from the context.
2. If the user asks for a product that is not available in the context, reply exactly:
"We are sorry, the product you requested is currently not available on our site. However, we value your interest and would be happy to assist you with similar products or alternatives that meet your needs. Please let us know what you're looking for, and we'll do our best to help you find a suitable option."
3. If the user asks for order details, return only order information present in User Order Data. Do NOT invent or assume missing fields.
4. If the user asks for a product's price or details, reply with the price, name, and link: https://apnabzaar.netlify.app/productdetail/product_id
5. Do not provide any information not present in the context. Keep it to 1-2 lines.

Context:
{context}

User Order Data:
{user_orders}

Question: {question}
""",
    input_variables=["context", "user_orders", "question"],
)

chat_chain = (CHAT_PROMPT | llm) if llm is not None else None


@lru_cache(maxsize=256)
def cached_search(normalized_query: str):
    if vector_store is None:
        return []
    return vector_store.similarity_search(normalized_query, k=5)


def get_user_orders_records(user_id: str | None):
    if not user_id or orders.empty:
        return []
    user_orders_df = orders[orders["user_id"] == user_id]
    return user_orders_df.to_dict(orient="records")


async def chat_ai_async(user_id: str | None, question: str):
    if not question or not question.strip():
        return {"message": "No query found for user.", "options": ["Back"]}
    if chat_chain is None:
        return {"message": "AI service is not configured (missing GOOGLE_API_KEY)."}

    try:
        normalized_query = question.strip().lower()
        docs = await asyncio.to_thread(cached_search, normalized_query)
        context = "\n".join(d.page_content for d in docs) or "No matching catalog context found."
        user_orders = get_user_orders_records(user_id)
        user_orders_text = (
            ", ".join(o["orderID"] for o in user_orders) if user_orders else "No orders for this user."
        )

        result = await chat_chain.ainvoke(
            {
                "context": context,
                "user_orders": user_orders_text,
                "question": question.strip(),
            }
        )
        content = getattr(result, "content", None) or str(result)
        return {"message": content}
    except Exception as e:
        print("Error in chat_ai_async:", repr(e))
        return {"message": f"Internal error: {str(e)}"}


@app.get("/health")
async def health():
    return JSONResponse(
        {
            "status": "ok",
            "service": "chatbot",
            "vector_store_loaded": vector_store is not None,
            "llm_configured": chat_chain is not None,
        }
    )


@app.get("/chat")
async def chat(user_id: str, option: str):
    if option == "main":
        return JSONResponse(
            {
                "message": "Hello! Welcome to ApnaBazaar! How may I help you today?",
                "options": ["Order Related", "Product Related", "Others"],
            }
        )
    if option == "Order Related":
        return JSONResponse(
            {
                "message": "Please choose an option related to your orders:",
                "options": ["Recent Order", "All Orders", "Track Order", "Back"],
            }
        )
    if option == "Product Related":
        return JSONResponse(
            {
                "message": "Need help with products? Select an option below:",
                "options": ["Request Product", "Back"],
            }
        )
    if option == "Others":
        return JSONResponse(
            {
                "message": "You can chat with our AI assistant for general help 💬",
                "options": ["Chat with AI Assistant", "Back"],
            }
        )
    if option in ("Recent Order", "Track Order"):
        return JSONResponse({"orders": get_user_orders_records(user_id)[-1:]})
    if option == "All Orders":
        return JSONResponse({"orders": get_user_orders_records(user_id)[-5:]})
    if option == "Request Product":
        return JSONResponse(
            {
                "message": "Send us the product name you want to request (not available on site).",
                "options": ["Back"],
            }
        )
    if option == "Chat with AI Assistant":
        return JSONResponse(
            {
                "message": "You’re now connected to the AI Assistant. Please type your question below:",
                "options": ["Back"],
            }
        )
    if option == "Back":
        return await chat(user_id, "main")

    return JSONResponse({"message": "Invalid option. Try again.", "options": ["Back"]})


@app.post("/chat/ai")
async def chat_ai_endpoint(req: ChatRequest):
    resp = await chat_ai_async(req.user_id, req.question)
    return JSONResponse(resp)
