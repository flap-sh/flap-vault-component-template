import { appOrigin, isAccount, readResult, signerOrigin, templateOrigin } from "./protocol.mjs";

let pending = false;

export const sdk = {
  signing: {
    open(account) {
      if (![appOrigin, templateOrigin].includes(location.origin)) return Promise.resolve({ status: "unavailable" });
      if (location.origin === templateOrigin && !isAccount(account)) return Promise.resolve({ status: "unavailable" });
      if (pending) return Promise.resolve({ status: "busy" });

      const request = crypto.randomUUID();
      const params = new URLSearchParams({ request, origin: location.origin });
      if (account) params.set("account", account);
      const popup = window.open(`${signerOrigin}/#${params}`, "_blank", "popup");
      if (!popup) return Promise.resolve({ status: "popup-blocked" });

      pending = true;
      return new Promise((resolve) => {
        const finish = (result) => {
          window.removeEventListener("message", onMessage);
          clearInterval(watch);
          clearTimeout(deadline);
          pending = false;
          popup.close();
          resolve(result);
        };
        const onMessage = (event) => {
          if (event.origin !== signerOrigin || event.source !== popup) return;
          const result = readResult(event.data, request);
          if (result) finish(result);
        };
        const watch = setInterval(() => {
          if (popup.closed) finish({ status: "cancelled" });
        }, 400);
        const deadline = setTimeout(() => finish({ status: "cancelled" }), 120_000);
        window.addEventListener("message", onMessage);
      });
    },
  },
};
