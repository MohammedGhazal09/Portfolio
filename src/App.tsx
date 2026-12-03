import { Component, lazy, Suspense, type ReactNode } from "react";
import { Toaster } from "./components/ui/toaster";
import { Toaster as Sonner } from "./components/ui/sonner";
import { TooltipProvider } from "./components/ui/tooltip";
import { BrowserRouter, Navigate, Outlet, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "./components/ThemeProvider";
import { SmoothScrollProvider } from "./components/SmoothScrollProvider";
import { ScrollProgress } from "./components/ScrollProgress";
import { GrainOverlay } from "./components/GrainOverlay";
import { Cursor } from "./components/Cursor";
import { Navigation } from "./components/Navigation";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";
// Plugins are registered as a side effect of importing this module
import "./lib/gsap";

const Room = lazy(() => import("./pages/Room"));

/** If the room cannot load (blocked download, lost GPU), visitors still get the work. */
class RoomGuard extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render = () => (this.state.failed ? <Navigate to="/work" replace /> : this.props.children);
}

const Shell = () => (
  <SmoothScrollProvider>
    <GrainOverlay />
    <ScrollProgress />
    <Cursor />
    <Navigation />
    <Outlet />
  </SmoothScrollProvider>
);

const App = () => (
  <ThemeProvider>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <Routes>
          <Route
            path="/"
            element={
              <RoomGuard>
                <Suspense fallback={<div className="fixed inset-0 bg-[#0b0d0a]" />}>
                  <Room />
                </Suspense>
              </RoomGuard>
            }
          />
          <Route element={<Shell />}>
            <Route path="/work" element={<Index />} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </TooltipProvider>
  </ThemeProvider>
);

export default App;
