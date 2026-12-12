import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './contexts/AppContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { MobileBottomNav } from './components/MobileBottomNav';
import { WhatsAppButton } from './components/WhatsAppButton';
import { HomePage } from './pages/HomePage';

const CookieConsentBanner = lazy(() =>
  import('./components/CookieConsentBanner').then((m) => ({ default: m.CookieConsentBanner }))
);
const CartDrawer = lazy(() =>
  import('./components/CartDrawer').then((m) => ({ default: m.CartDrawer }))
);
const ShopPage = lazy(() =>
  import('./pages/ShopPage').then((m) => ({ default: m.ShopPage }))
);
const AiAssistantWidget = lazy(() =>
  import('./components/AiAssistantWidget').then((m) => ({ default: m.AiAssistantWidget }))
);

const ProductDetailsPage = lazy(() =>
  import('./pages/ProductDetailsPage').then((m) => ({ default: m.ProductDetailsPage }))
);
const AboutPage = lazy(() =>
  import('./pages/StaticInfoPages').then((m) => ({ default: m.AboutPage }))
);
const ContactPage = lazy(() =>
  import('./pages/StaticInfoPages').then((m) => ({ default: m.ContactPage }))
);
const PolicyPage = lazy(() =>
  import('./pages/StaticInfoPages').then((m) => ({ default: m.PolicyPage }))
);
const CartPage = lazy(() =>
  import('./pages/ShoppingPages').then((m) => ({ default: m.CartPage }))
);
const CheckoutPage = lazy(() =>
  import('./pages/ShoppingPages').then((m) => ({ default: m.CheckoutPage }))
);
const OrderConfirmationPage = lazy(() =>
  import('./pages/ShoppingPages').then((m) => ({ default: m.OrderConfirmationPage }))
);
const WishlistPage = lazy(() =>
  import('./pages/ShoppingPages').then((m) => ({ default: m.WishlistPage }))
);
const AuthPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.AuthPage }))
);
const AccountPortalPage = lazy(() =>
  import('./pages/AccountPortalPage').then((m) => ({ default: m.AccountPortalPage }))
);
const AdminDashboardPage = lazy(() =>
  import('./pages/admin/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);

const PageLoader: React.FC = () => (
  <div className="min-h-[55vh] flex items-center justify-center">
    <div className="w-7 h-7 rounded-full border-2 border-[#E5E7EB] border-t-[#F06A28] animate-spin" />
  </div>
);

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
  const location = useLocation();
  const { cartDrawerOpen, cookieBannerOpen } = useApp();
  const isAdminRoute = location.pathname.startsWith('/admin');

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#1E242B] dark:bg-[#0F1419] dark:text-[#F1F5F9] pb-14 md:pb-0">
      {!isAdminRoute && <Navbar />}
      <main className="flex-1">
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/shop" element={<ShopPage mode="all" />} />
            <Route path="/fabrics" element={<ShopPage mode="all" forcedCategory="fabrics" />} />
            <Route path="/fabrics/:materialSlug" element={<ShopPage mode="all" forcedCategory="fabrics" />} />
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

            <Route path="/login" element={<AuthPage initialTab="login" />} />
            <Route path="/register" element={<AuthPage initialTab="register" />} />
            <Route path="/reset-password" element={<AuthPage initialTab="reset" />} />
            <Route path="/otp" element={<Navigate to="/login" replace />} />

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
            <Route path="/cancellation-policy" element={<PolicyPage type="cancellation" />} />
            <Route path="/terms" element={<PolicyPage type="terms" />} />

            <Route path="/admin/login" element={<AuthPage initialTab="login" adminMode />} />
            <Route path="/admin/*" element={<AdminDashboardPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
      {!isAdminRoute && <Footer />}
      {!isAdminRoute && <MobileBottomNav />}
      {!isAdminRoute && (
        <Suspense fallback={null}>
          <AiAssistantWidget />
        </Suspense>
      )}
      <WhatsAppButton />
      {cartDrawerOpen && (
        <Suspense fallback={null}>
          <CartDrawer />
        </Suspense>
      )}
      {!isAdminRoute && cookieBannerOpen && (
        <Suspense fallback={null}>
          <CookieConsentBanner />
        </Suspense>
      )}
      <ToastBanner />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <LanguageProvider>
          <AppProvider>
            <AppShell />
          </AppProvider>
        </LanguageProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
