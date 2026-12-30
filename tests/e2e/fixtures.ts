import type { Response } from "@playwright/test";
import {
  isTrackedOrderRoute,
  normalizeHttpPath,
  parseResponseBody,
  slugifyEvidenceName,
} from "../playwright/evidence.js";
import { test as base, expect, type PlaywrightFixtures } from "../playwright/fixtures.js";

export interface E2EFixtures extends PlaywrightFixtures {
  captureUiScreenshot: (label: string) => Promise<void>;
  _e2eEvidenceBridge: void;
}

export const test = base.extend<E2EFixtures>({
  captureUiScreenshot: async ({ page, evidence }, use) => {
    await use(async (label: string) => {
      const safeLabel = slugifyEvidenceName(label, 40);
      const buffer = await page.screenshot({ fullPage: true });
      evidence.addScreenshotFile(`ui-${safeLabel}.png`, buffer);
    });
  },

  _e2eEvidenceBridge: [
    async ({ page, evidence }, use) => {
      const pendingCaptures: Array<Promise<void>> = [];

      const onResponse = (response: Response): void => {
        const url = response.url();
        if (!isTrackedOrderRoute(url)) {
          return;
        }

        const fill = evidence.reserveHttpExchangeSlot("browser_ui");
        const req = response.request();

        const capturePromise = (async () => {
          try {
            const [reqHeaders, resHeaders, rawResBody] = await Promise.all([
              req.allHeaders(),
              response.allHeaders(),
              response.text(),
            ]);
            const rawReqBody = req.postData();
            fill({
              request: {
                method: req.method().toUpperCase(),
                path: normalizeHttpPath(url),
                headers: reqHeaders,
                body:
                  rawReqBody === null
                    ? null
                    : parseResponseBody(rawReqBody, reqHeaders["content-type"]),
              },
              response: {
                status: response.status(),
                headers: resHeaders,
                body: parseResponseBody(rawResBody, resHeaders["content-type"]),
              },
            });
          } catch {
            // Não mascara erro do teste caso a página encerre durante leitura do corpo.
          }
        })();

        pendingCaptures.push(capturePromise);
      };

      page.on("response", onResponse);

      try {
        await use();
      } finally {
        page.off("response", onResponse);
        await Promise.allSettled(pendingCaptures);
        if (!page.isClosed()) {
          try {
            const png = await page.screenshot({ fullPage: true });
            evidence.addScreenshotFile("ui-final.png", png);
          } catch {
            // Mantém o fluxo original caso a captura final não esteja disponível.
          }
        }
      }
    },
    { auto: true },
  ],
});

export { expect };
