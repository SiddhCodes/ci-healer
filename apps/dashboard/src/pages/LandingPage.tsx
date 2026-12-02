import { GuardrailsSection } from "../components/landing/GuardrailsSection";
import { HeroSection } from "../components/landing/HeroSection";
import { HowItWorksSection } from "../components/landing/HowItWorksSection";
import { LandingFooter } from "../components/landing/LandingFooter";
import { LandingNavbar } from "../components/landing/LandingNavbar";
import { useGetMeQuery } from "../store/authApi";

export function LandingPage() {
  const { data: me } = useGetMeQuery();

  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#111111]">
      <LandingNavbar isAuthenticated={Boolean(me)} />
      <HeroSection />
      <HowItWorksSection />
      <GuardrailsSection />
      <LandingFooter />
    </div>
  );
}
