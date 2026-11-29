import PublicEnhancements from "@/components/site/PublicEnhancements";
import PageTransition from "@/components/layout/PageTransition";
import PublicModuleStatusProvider from "@/contexts/PublicModuleStatusContext";
import { BRANDING } from "@/lib/branding";
import { absoluteUrl } from "@/lib/seo";
import { JsonLd } from "@/lib/seo-jsonld";
import "../public-design-system.css";
import "./articles.css";
import "./public-footer.css";
import "./public-motion.css";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  const organizationId = absoluteUrl("/#organization");

  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Organization",
          "@id": organizationId,
          name: BRANDING.orgName,
          alternateName: [BRANDING.orgShortName, BRANDING.acronym],
          url: absoluteUrl("/"),
          logo: {
            "@type": "ImageObject",
            url: absoluteUrl(BRANDING.publicEmblemUrl),
          },
          description: BRANDING.description,
        }}
      />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: BRANDING.appName,
          url: absoluteUrl("/"),
          inLanguage: "zh-TW",
          publisher: { "@id": organizationId },
        }}
      />
      <PublicEnhancements />
      <PublicModuleStatusProvider>
        <PageTransition>{children}</PageTransition>
      </PublicModuleStatusProvider>
    </>
  );
}
