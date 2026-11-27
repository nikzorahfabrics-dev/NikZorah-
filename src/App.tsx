import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { motion } from 'motion/react';
import { AppProvider, useApp } from './contexts/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { CartDrawer } from './components/CartDrawer';
import { MobileBottomNav } from './components/MobileBottomNav';
import { WhatsAppButton } from './components/WhatsAppButton';
import { HomePage } from './pages/HomePage';
import { ShopPage } from './pages/ShopPage';
import { ProductDetailsPage } from './pages/ProductDetailsPage';
import { AboutPage, ContactPage, PolicyPage, TrackOrderPage } from './pages/StaticInfoPages';
import { CartPage, CheckoutPage, OrderConfirmationPage, WishlistPage } from './pages/ShoppingPages';
import { AuthPage } from './pages/AuthPages';
import { AccountPortalPage } from './pages/AccountPortalPage';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';

const ToastBanner: React.FC = () => {
  const { toast } = useApp();
  if (!toast) return null;
  const tone =
    toast.type === 'error'
      ? 'bg-red-700 text-white'
      : toast.type === 'success'
      ? 'bg-[#1E242B] text-white border border-[#F06A28]/40'
      : 'bg-[#1E242B] text-white';
  return (
    <div className={`fixed bottom-20 md:bottom-5 start-5 z-50 px-4 py-3 rounded-lg shadow-lg text-xs font-medium ${tone}`}>
      {toast.message}
    </div>
  );
};

const AppShell: React.FC = () => {
  const { mapsQuotaExceeded } = useApp();
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith('/admin');

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#1E242B] dark:bg-[#0F1419] dark:text-[#F1F5F9] pb-14 md:pb-0">
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      {!isAdminRoute && <Navbar />}
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
        className="flex-1"
      >
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/shop" element={<ShopPage mode="all" />} />
          <Route path="/fabrics" element={<ShopPage mode="all" forcedCategory="fabrics" />} />
          <Route path="/watches" element={<ShopPage mode="all" forcedCategory="watches" />} />
          <Route path="/categories/:slug" element={<ShopPage mode="all" />} />
          <Route path="/collections" element={<ShopPage mode="collections" />} />
          <Route path="/new-arrivals" element={<ShopPage mode="new-arrivals" />} />
          <Route path="/best-sellers" element={<ShopPage mode="best-sellers" />} />
          <Route path="/sale" element={<ShopPage mode="sale" />} />
          <Route path="/search" element={<ShopPage mode="search" />} />
          <Route path="/product/:id" element={<ProductDetailsPage />} />

          <Route path="/wishlist" element={<WishlistPage />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/order-confirmation/:orderId" element={<OrderConfirmationPage />} />
          <Route path="/track-order" element={<TrackOrderPage />} />

          <Route path="/login" element={<AuthPage initialTab="login" />} />
          <Route path="/register" element={<AuthPage initialTab="register" />} />
          <Route path="/otp" element={<AuthPage initialTab="otp" />} />
          <Route path="/forgot-password" element={<AuthPage initialTab="forgot" />} />

          <Route path="/account" element={<AccountPortalPage initialSection="profile" />} />
          <Route path="/account/orders" element={<AccountPortalPage initialSection="orders" />} />
          <Route path="/account/wishlist" element={<AccountPortalPage initialSection="wishlist" />} />
          <Route path="/account/addresses" element={<AccountPortalPage initialSection="addresses" />} />
          <Route path="/account/returns" element={<AccountPortalPage initialSection="returns" />} />
          <Route path="/account/notifications" element={<AccountPortalPage initialSection="notifications" />} />
          <Route path="/account/support" element={<AccountPortalPage initialSection="support" />} />
          <Route path="/account/settings" element={<AccountPortalPage initialSection="settings" />} />
          <Route path="/account/loyalty" element={<Navigate to="/account" replace />} />

          <Route path="/wholesale/*" element={<Navigate to="/shop" replace />} />
          <Route path="/wholesale" element={<Navigate to="/shop" replace />} />
          <Route path="/reseller/*" element={<Navigate to="/shop" replace />} />
          <Route path="/reseller" element={<Navigate to="/shop" replace />} />

          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/faq" element={<PolicyPage type="faq" />} />
          <Route path="/shipping-policy" element={<PolicyPage type="shipping" />} />
          <Route path="/return-policy" element={<PolicyPage type="return" />} />
          <Route path="/privacy-policy" element={<PolicyPage type="privacy" />} />
          <Route path="/terms" element={<PolicyPage type="terms" />} />

          <Route path="/admin/*" element={<AdminDashboardPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </motion.div>
      {!isAdminRoute && <Footer />}
      {!isAdminRoute && <MobileBottomNav />}
      <WhatsAppButton />
      <CartDrawer />
      <ToastBanner />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppProvider>
          <AppShell />
        </AppProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
