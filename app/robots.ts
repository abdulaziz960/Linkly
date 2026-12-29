import type { MetadataRoute } from "next";

// The admin area is left out on purpose: listing it here would publish its path, and its pages already
// carry noindex, nofollow behind a sign-in.
const disallow = [
  "/api/",
  "/dashboard/",
  "/billing/",
  "/checkout/"
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/en", "/privacy", "/terms", "/contact", "/faq", "/features", "/how-it-works", "/app", "/blog", "/solutions", "/data-deletion"],
        disallow
      },
      // Explicitly welcome OpenAI's search crawler (distinct from GPTBot,
      // which crawls for model training, not search - not addressed here).
      {
        userAgent: "OAI-SearchBot",
        allow: ["/", "/en", "/privacy", "/terms", "/contact", "/faq", "/features", "/how-it-works", "/app", "/blog", "/solutions", "/data-deletion"],
        disallow
      }
    ],
    sitemap: "https://linklysa.io/sitemap.xml",
    host: "https://linklysa.io"
  };
}
