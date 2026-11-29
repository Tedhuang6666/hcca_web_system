import { describe, expect, it, vi } from "vitest";

import { installGlobalClientErrorReporter, reportClientError } from "./client-error-reporter";

describe("client error reporter", () => {
  it("ignores images removed while their failure is being diagnosed", async () => {
    let finishProbe!: (response: Response) => void;
    const fetchMock = vi.fn().mockImplementation(() => new Promise<Response>((resolve) => {
      finishProbe = resolve;
    }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();
    const beforeProbe = document.createElement("img");
    const duringProbe = document.createElement("img");
    beforeProbe.src = "/shop/104/detached-before.webp";
    duringProbe.src = "/shop/104/detached-during.webp";
    document.body.append(beforeProbe, duringProbe);
    try {
      beforeProbe.dispatchEvent(new Event("error"));
      beforeProbe.remove();
      await Promise.resolve();
      expect(fetchMock).not.toHaveBeenCalled();

      duringProbe.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      duringProbe.remove();
      finishProbe(new Response(null, { status: 200 }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls.every(([, init]) => init.method === "HEAD")).toBe(true);
    } finally { uninstall(); beforeProbe.remove(); duringProbe.remove(); }
  });

  it("keeps undecodable connected images even when the diagnostic HEAD returns 200", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();
    const img = document.createElement("img");
    img.src = "/shop/104/undecodable-200.webp";
    document.body.append(img);
    try {
      img.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const payload = JSON.parse(String(fetchMock.mock.calls[1][1].body));
      expect(payload.context.diagnostics.resource_probe_status).toBe(200);
      expect(payload.context.diagnostics.image_natural_width).toBe(0);
    } finally { uninstall(); img.remove(); }
  });

  it("preserves cross-realm React error stacks and digests", () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();
    try {
      window.dispatchEvent(new ErrorEvent("error", { error: {
        message: "Minified React error #419", stack: "Error: SSR failure\n at render (app.js:1:2)",
        digest: "ssr-419-regression",
      } }));
      const payload = JSON.parse(String(fetchMock.mock.calls[0][1].body));
      expect(payload.message).toBe("Minified React error #419");
      expect(payload.stack).toContain("at render");
      expect(payload.context.diagnostics.error_digest).toBe("ssr-419-regression");
    } finally { uninstall(); }
  });

  it("filters an image error only when its source was replaced or it recovered", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();
    const img = document.createElement("img");
    img.src = "/shop/104/replaced.webp";
    document.body.append(img);
    try {
      img.dispatchEvent(new Event("error"));
      img.src = "/shop/104/fallback.webp";
      await Promise.resolve();
      Object.defineProperties(img, { complete: { value: true }, naturalWidth: { value: 100 } });
      img.dispatchEvent(new Event("error"));
      await Promise.resolve();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally { uninstall(); img.remove(); }
  });

  it("bounds public asset probes and keeps external tile failures without probing them", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();
    const images = Array.from({ length: 6 }, (_, i) => {
      const img = document.createElement("img");
      img.src = i === 5 ? "https://tile.openstreetmap.org/16/1/2.png" : `/shop/104/probe-${i}.webp`;
      document.body.append(img);
      return img;
    });
    try {
      for (const image of images) image.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(10));
      const probes = fetchMock.mock.calls.filter(([, init]) => init.method === "HEAD");
      expect(probes).toHaveLength(4);
      expect(probes.every(([url]) => String(url).startsWith(window.location.origin))).toBe(true);
      const reports = fetchMock.mock.calls.filter(([, init]) => init.method === "POST")
        .map(([, init]) => JSON.parse(String(init.body)));
      expect(reports).toHaveLength(6);
      expect(reports.find(report => report.message.includes("openstreetmap"))
        .context.diagnostics.resource_probe_result).toBe("skipped");
      expect(reports.filter(report => report.context.diagnostics.resource_probe_status === 404)).toHaveLength(4);
    } finally { uninstall(); images.forEach(image => image.remove()); }
  });

  it("records exact resource paths and browser timing without retaining URL queries", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("performance", { getEntriesByName: vi.fn().mockReturnValue([{
      responseStatus: 404, duration: 125, transferSize: 380, encodedBodySize: 80,
      nextHopProtocol: "h2", initiatorType: "img",
    }, {
      responseStatus: 200, duration: 5, transferSize: 0, encodedBodySize: 0,
      nextHopProtocol: "h2", initiatorType: "fetch",
    }]) });
    const uninstall = installGlobalClientErrorReporter();
    const img = document.createElement("img");
    img.src = "/shop/104/evidence-01.webp?token=private#section";
    document.body.append(img);
    try {
      img.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const payload = JSON.parse(String(fetchMock.mock.calls[0][1].body));
      expect(payload.context.diagnostics).toEqual(expect.objectContaining({
        resource_path: "/shop/104/evidence-01.webp", resource_status: 404,
        resource_duration_ms: 125, resource_timing_available: true,
        resource_transfer_bytes: 380, resource_encoded_bytes: 80, resource_protocol: "h2",
      }));
      expect(JSON.stringify(payload)).not.toContain("private");
    } finally {
      uninstall(); img.remove(); vi.unstubAllGlobals();
    }
  });

  it("identifies failed links that have no href", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "image";
    document.head.append(link);
    try {
      link.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const payload = JSON.parse(String(fetchMock.mock.calls[0][1].body));
      expect(payload.scope).toBe("resource:link");
      expect(payload.message).toContain("[link rel=preload as=image href=missing]");
    } finally {
      uninstall(); link.remove();
    }
  });

  it("ignores responsive image preloads that intentionally omit href", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "image";
    link.setAttribute("imagesrcset", "/_next/image/v2?url=%2Fimages%2Fhero.webp 640w");
    document.head.append(link);
    try {
      link.dispatchEvent(new Event("error"));
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      uninstall(); link.remove();
    }
  });

  it("records the source path for failed optimized images without URL queries", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();
    const img = document.createElement("img");
    img.src = "/_next/image/v2?url=%2Fapi%2Fsite%2Fpublic%2Fimages%2Fpublic-site%2Fdd1ebb73.webp&width=640&quality=75";
    document.body.append(img);
    try {
      img.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const payload = JSON.parse(String(fetchMock.mock.calls[0][1].body));
      expect(payload.message).toContain(
        `[source=${window.location.origin}/api/site/public/images/public-site/dd1ebb73.webp]`,
      );
      expect(payload.message).not.toContain("width=640");
      expect(payload.message).not.toContain("quality=75");
    } finally {
      uninstall(); img.remove();
    }
  });

  it("marks missing resource timing explicitly without inventing an HTTP status", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("performance", { getEntriesByName: vi.fn().mockReturnValue([]) });
    const uninstall = installGlobalClientErrorReporter();
    const img = document.createElement("img");
    img.src = "/shop/104/no-timing.webp";
    document.body.append(img);
    try {
      img.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "HEAD", credentials: "same-origin" });
      const payload = JSON.parse(String(fetchMock.mock.calls[1][1].body));
      expect(payload.context.diagnostics.resource_timing_available).toBe(false);
      expect(payload.context.diagnostics.resource_status).toBeUndefined();
      expect(payload.context.diagnostics.resource_probe_status).toBe(202);
      expect(payload.context.diagnostics.image_connected).toBe(true);
    } finally {
      uninstall(); img.remove(); vi.unstubAllGlobals();
    }
  });

  it("filters optional telemetry failures while preserving business requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    for (const scope of ["api.network", "api.timeout", "api.refresh-network"]) {
      await reportClientError({
        scope, message: `Optional telemetry ${scope}`,
        diagnostics: { request_method: "POST", request_path: "/analytics/page-views?source=test" },
      });
      await reportClientError({
        scope, message: `Article view telemetry ${scope}`,
        diagnostics: {
          request_method: "POST",
          request_path: "/site/pages/exam-scope-id-id/view?source=test",
        },
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    await reportClientError({
      scope: "api.timeout", message: "Business request timed out",
      diagnostics: { request_method: "POST", request_path: "/shop/registrations" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the enforced CSP report without duplicating the inline style resource error", () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();
    const style = document.createElement("style");
    document.head.append(style);
    try {
      style.dispatchEvent(new Event("error"));
      expect(fetchMock).not.toHaveBeenCalled();
      const event = new Event("securitypolicyviolation");
      Object.defineProperties(event, {
        disposition: { value: "enforce" },
        effectiveDirective: { value: "style-src-elem" },
        blockedURI: { value: "inline" },
      });
      window.dispatchEvent(event);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).scope)
        .toBe("securitypolicyviolation");
    } finally {
      uninstall();
      style.remove();
    }
  });

  it.each([
    { scope: "api.offline", diagnostics: undefined },
    { scope: "api.network", diagnostics: { failure_kind: "offline" as const } },
    { scope: "securitypolicyviolation", diagnostics: { csp_disposition: "report" as const } },
  ])("does not send expected observations: $scope", async (input) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(reportClientError({ message: "Expected observation", ...input })).resolves.toBeNull();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("filters offline connection failures but still reports runtime errors and online failures", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      for (const scope of ["api.network", "api.timeout", "api.refresh-network", "resource:img"]) {
        await reportClientError({ scope, message: `Offline ${scope}` });
      }
      expect(fetchMock).not.toHaveBeenCalled();

      await reportClientError({ scope: "window.error", message: "Runtime error while offline" });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      online.mockReturnValue(true);
      await reportClientError({ scope: "api.network", message: "Online network failure" });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      online.mockRestore();
    }
  });

  it("attributes errors to the commit supplied by the production build", async () => {
    vi.stubEnv("NEXT_PUBLIC_BUILD_COMMIT", "build-commit-for-error-report");
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await reportClientError({ scope: "window.error", message: "Version attribution regression" });
      expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).context.release)
        .toBe("build-commit-for-error-report");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("filters known third-party, optional asset, and WebView noise", () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();

    const cloudflareScript = document.createElement("script");
    cloudflareScript.src = "https://static.cloudflareinsights.com/beacon.min.js";
    cloudflareScript.dispatchEvent(new Event("error"));

    const mapTile = document.createElement("img");
    mapTile.src = "https://server.arcgisonline.com/ArcGIS/rest/services/tile.png";
    mapTile.dispatchEvent(new Event("error"));

    const emblem = document.createElement("img");
    emblem.src = "/brand/hcca-emblem-64.avif";
    emblem.dispatchEvent(new Event("error"));

    window.dispatchEvent(
      new ErrorEvent("error", { message: "Error invoking postMessage: Java object is gone" }),
    );
    window.dispatchEvent(new ErrorEvent("error", { message: "Script error." }));
    window.dispatchEvent(
      new ErrorEvent("error", {
        message: "undefined is not an object (evaluating 'window.webkit.messageHandlers')",
      }),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    uninstall();
  });

  it("groups cache-busted resources and RSC CSP violations without hiding the first report", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();

    for (const hash of ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]) {
      const image = document.createElement("img");
      image.src = `https://hcca.tw/api/uploads/surveys/${hash}.png?signature=${hash}`;
      document.body.append(image);
      image.dispatchEvent(new Event("error"));
    }

    for (const [index, token] of ["first", "second"].entries()) {
      if (index === 1) window.history.pushState({}, "", "/dashboard");
      const event = new Event("securitypolicyviolation");
      Object.defineProperties(event, {
        effectiveDirective: { value: "connect-src" },
        blockedURI: { value: `https://hcca.tw/surveys?_rsc=${token}` },
        disposition: { value: "enforce" },
        sourceFile: { value: "https://hcca.tw/_next/static/chunks/app.js?token=private" },
        lineNumber: { value: 12 },
        columnNumber: { value: 7 },
      });
      window.dispatchEvent(event);
    }

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payloads = fetchMock.mock.calls.map(call => JSON.parse(String(call[1].body)));
    const resourcePayload = payloads.find(payload => payload.scope === "resource:img");
    const cspPayload = payloads.find(payload => payload.scope === "securitypolicyviolation");
    expect(resourcePayload.message).toContain("%7Basset%7D.png");
    expect(resourcePayload.message).not.toContain("signature=");
    expect(resourcePayload.context.diagnostics).toMatchObject({
      failure_kind: "resource",
      resource_origin: "https://hcca.tw",
    });
    expect(cspPayload.message).toBe("CSP blocked connect-src: https://hcca.tw");
    expect(cspPayload.pathname).toBe("/");
    expect(cspPayload.context).toMatchObject({
      page_origin: window.location.origin,
      api_origin: expect.any(String),
      diagnostics: {
        failure_kind: "csp",
        csp_directive: "connect-src",
        csp_disposition: "enforce",
        csp_blocked_source: "https://hcca.tw",
        csp_source_origin: "https://hcca.tw",
        error_source: "https://hcca.tw/_next/static/chunks/app.js",
        csp_line_number: 12,
        csp_column_number: 7,
      },
    });
    uninstall();
    window.history.replaceState({}, "", "/");
  });

  it("filters browser extension, optional telemetry, and abort noise", () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();

    for (const blockedURI of [
      "chrome-extension://extension-id/injected.js",
      "https://hcca.tw/cdn-cgi/rum?version=1",
      "https://static.cloudflareinsights.com/beacon.min.js",
    ]) {
      const event = new Event("securitypolicyviolation");
      Object.defineProperties(event, {
        disposition: { value: "enforce" },
        effectiveDirective: { value: "connect-src" },
        blockedURI: { value: blockedURI },
      });
      window.dispatchEvent(event);
    }

    const rejection = new Event("unhandledrejection");
    Object.defineProperty(rejection, "reason", {
      value: new DOMException("Request was cancelled", "AbortError"),
    });
    window.dispatchEvent(rejection);

    expect(fetchMock).not.toHaveBeenCalled();
    uninstall();
  });

  it("filters inline CSP reports created by browser extensions", () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const uninstall = installGlobalClientErrorReporter();

    const event = new Event("securitypolicyviolation");
    Object.defineProperties(event, {
      disposition: { value: "enforce" },
      effectiveDirective: { value: "style-src-elem" },
      blockedURI: { value: "inline" },
      sourceFile: { value: "chrome-extension://extension-id/content.js" },
    });
    window.dispatchEvent(event);

    expect(fetchMock).not.toHaveBeenCalled();
    uninstall();
  });

  it("suppresses a Next chunk failure when cache recovery reloads the page", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const originalCaches = Object.getOwnPropertyDescriptor(window, "caches");
    Object.defineProperty(window, "caches", {
      configurable: true,
      value: { delete: vi.fn().mockResolvedValue(true) },
    });
    vi.useFakeTimers();
    sessionStorage.removeItem("hcca:chunk-reload-at");
    const uninstall = installGlobalClientErrorReporter();

    try {
      const script = document.createElement("script");
      script.src = "/_next/static/chunks/app.js";
      document.body.append(script);
      script.dispatchEvent(new Event("error"));
      await vi.advanceTimersByTimeAsync(50);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(sessionStorage.getItem("hcca:chunk-reload-at")).not.toBeNull();

      script.dispatchEvent(new Event("error"));

      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      uninstall();
      vi.useRealTimers();
      sessionStorage.removeItem("hcca:chunk-reload-at");
      if (originalCaches) {
        Object.defineProperty(window, "caches", originalCaches);
      } else {
        Reflect.deleteProperty(window, "caches");
      }
    }
  });

  it("sends bounded browser context with each report", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error_id: "client-error-1" }), { status: 202 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await reportClientError({ message: "Browser failed", pathname: "/documents" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(payload.pathname).toBe("/documents");
    expect(payload.context).toMatchObject({
      language: expect.any(String),
      viewport: expect.stringMatching(/^\d+x\d+$/),
      online: expect.any(Boolean),
      visibility_state: expect.any(String),
    });
  });
});
