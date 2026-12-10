import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import "./styles.css";
import { api, queryClient } from "./api";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Inventory from "./pages/Inventory";
import ItemDetail from "./pages/ItemDetail";
import InventoryCount from "./pages/InventoryCount";
import Suppliers from "./pages/Suppliers";
import OrderList from "./pages/OrderList";
import Orders from "./pages/Orders";
import OrderDetail from "./pages/OrderDetail";
import Recipes from "./pages/Recipes";
import RecipeEditor from "./pages/RecipeEditor";
import Receipts from "./pages/Receipts";
import ReceiptReview from "./pages/ReceiptReview";
import Deliveries from "./pages/Deliveries";
import Sales from "./pages/Sales";
import Payroll from "./pages/Payroll";
import PrimeCost from "./pages/PrimeCost";
import Settings from "./pages/Settings";

export interface Me { id: number; email: string; name: string; role: "owner" | "manager" | "staff" }

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    api<Me>("/auth/me").then(setMe).catch(() => setMe(null));
    const out = () => { setMe(null); queryClient.clear(); };
    window.addEventListener("saaviq:logout", out);
    return () => window.removeEventListener("saaviq:logout", out);
  }, []);
  if (me === undefined) return null;
  if (!me) return <Login onIn={setMe} />;
  return (
    <Routes>
      <Route element={<Layout me={me} onOut={() => { setMe(null); queryClient.clear(); }} />}>
        <Route index element={<Dashboard />} />
        <Route path="inventory" element={<Inventory />} />
        <Route path="inventory/count" element={<InventoryCount />} />
        <Route path="inventory/:id" element={<ItemDetail />} />
        <Route path="suppliers" element={<Suppliers />} />
        <Route path="suppliers/:id/order-list" element={<OrderList />} />
        <Route path="orders" element={<Orders />} />
        <Route path="orders/:id" element={<OrderDetail />} />
        <Route path="recipes" element={<Recipes />} />
        <Route path="recipes/:id" element={<RecipeEditor />} />
        <Route path="receipts" element={<Receipts />} />
        <Route path="receipts/:id" element={<ReceiptReview />} />
        <Route path="deliveries" element={<Deliveries />} />
        <Route path="packages" element={<Navigate to="/deliveries" replace />} />
        <Route path="sales" element={<Sales />} />
        <Route path="payroll" element={<Payroll />} />
        <Route path="prime-cost" element={<PrimeCost />} />
        <Route path="settings" element={<Settings me={me} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
