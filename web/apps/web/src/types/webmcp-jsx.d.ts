import "react";

declare module "react" {
  // W3C / Chromium 2026 Declarative WebMCP HTML Form & Input Attributes
  interface FormHTMLAttributes<T> {
    toolname?: string;
    tooldescription?: string;
    toolautosubmit?: boolean;
  }

  interface InputHTMLAttributes<T> {
    toolparamdescription?: string;
    toolparamtitle?: string;
  }

  interface SelectHTMLAttributes<T> {
    toolparamdescription?: string;
    toolparamtitle?: string;
  }
}
