// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderAdmin } from "../src/admin/admin-controller.js";

/** @param {unknown} mirroredRole */
function stubClerk(mirroredRole) {
  return { initialize: vi.fn(async () => true), mirroredRole };
}

/** @type {HTMLElement} */
let root;

beforeEach(() => {
  document.body.innerHTML = "<div id='admin-root'></div>";
  root = /** @type {HTMLElement} */ (document.getElementById("admin-root"));
  // SHELL-04's routing pushes real history state (?panel=...); without a
  // reset here, a later test inherits whichever panel an earlier test last
  // navigated to instead of getting its own default.
  window.history.replaceState({}, "", "/admin");
});

describe("the /admin route itself", () => {
  it("is rewritten to the SPA, or a reload lands on a 404 instead of the guard", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8"));
    expect(config.rewrites).toEqual(
      expect.arrayContaining([
        { source: "/admin", destination: "/index.html" }
      ])
    );
  });

  it("is routed to the admin controller by the entry point", () => {
    const app = readFileSync("src/app.js", "utf8");
    expect(app).toContain('url.pathname === "/admin"');
    // Dynamic, so the admin bundle stays off the gameplay path.
    expect(app).toMatch(/import\("\.\/admin\/admin-controller\.js"\)/);
    // And a rejected import must still render something retryable, or a stale
    // deployment leaves /admin blank.
    expect(app).toMatch(/\.catch\(\(\) => \{[\s\S]*Admin could not load\./);
  });
});

describe("SHELL-11 — one shell owns skip-link, header, and main landmark", () => {
  it("is the only place any of the three /admin states build that chrome", () => {
    // Before this, the authorized workbench, the denial/loading frame, and
    // the chunk-load-failure fallback each wrote their own
    // `<a class="skip-link">` + header + `#admin-main`. All three now call
    // through admin-shell.js instead of repeating it.
    const shell = readFileSync("src/admin/admin-shell.js", "utf8");
    expect(shell).toContain('id="admin-main"');
    expect(shell).toContain('tabindex="-1"');

    const view = readFileSync("src/admin/admin-view.js", "utf8");
    expect(view).toContain('from "./admin-shell.js"');
    expect(view).not.toContain("#admin-main");

    const controller = readFileSync("src/admin/admin-controller.js", "utf8");
    expect(controller).toContain('from "./admin-shell.js"');
    expect(controller).not.toContain("#admin-main");

    const app = readFileSync("src/app.js", "utf8");
    expect(app).toMatch(/import\("\.\/admin\/admin-shell\.js"\)/);
    expect(app).not.toContain("#admin-main");
  });
});

describe("renderAdmin", () => {
  it("shows a denial and fetches nothing for a non-staff Explorer", async () => {
    const loadProfile = vi.fn();
    await renderAdmin(root, { clerk: stubClerk("player"), loadProfile });
    expect(loadProfile).not.toHaveBeenCalled();
    expect(root.dataset.adminState).toBe("role");
    expect(root.textContent).toContain("This area is for staff.");
    expect(root.textContent).not.toContain("Admin tools");
  });

  it("renders the shell once the profile confirms the mirrored role", async () => {
    const loadProfile = vi.fn(async () => ({
      access: { role: "admin", permissions: ["audit:read"] }
    }));
    await renderAdmin(root, { clerk: stubClerk("admin"), loadProfile });
    expect(root.dataset.adminState).toBe("allowed");
    expect(root.querySelector("h1")?.textContent).toBe("Admin");
    expect(root.textContent).toContain("admin");
  });

  it("denies a mirror the profile does not back", async () => {
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({ access: { role: "player", permissions: [] } })
    });
    expect(root.dataset.adminState).toBe("profile");
    expect(root.textContent).toContain("does not have an admin role");
  });

  it("says so rather than guessing when the profile is unreachable", async () => {
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => {
        throw new Error("offline");
      }
    });
    expect(root.dataset.adminState).toBe("unavailable");
    expect(root.textContent).toContain("Admin is unavailable.");
  });

  it("denies rather than throwing when Clerk itself fails to load", async () => {
    const loadProfile = vi.fn();
    await renderAdmin(root, {
      clerk: {
        initialize: async () => {
          throw new Error("clerk blocked");
        },
        mirroredRole: null
      },
      loadProfile
    });
    expect(root.dataset.adminState).toBe("role");
    expect(loadProfile).not.toHaveBeenCalled();
  });

  it("builds its Clerk browser with no change callback", async () => {
    // Regression: createClerkBrowser fires onChange on every load, not only on
    // a real auth change, so a reloading callback here looped forever in any
    // environment that had a Clerk key.
    const createClerk = vi.fn(() => stubClerk("player"));
    await renderAdmin(root, { createClerk, loadProfile: vi.fn() });
    expect(createClerk).toHaveBeenCalledTimes(1);
    expect(createClerk).toHaveBeenCalledWith();
  });

  it("escapes the role it echoes back", async () => {
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: {
          role: "<img src=x onerror=alert(1)>",
          permissions: ["audit:read"]
        }
      })
    });
    expect(root.querySelector("img")).toBeNull();
  });

  it("renders only the tools a moderator may use", async () => {
    const client = staffClient();
    client.listAdminUsers.mockResolvedValue({
      users: [
        {
          userId: "user_1",
          username: "Nova",
          role: "player",
          membershipState: "none"
        }
      ],
      hasMore: true
    });
    await renderAdmin(root, {
      clerk: stubClerk("moderator"),
      loadProfile: async () => ({
        access: {
          role: "moderator",
          permissions: [
            "audit:read",
            "questions:read",
            "questions:write",
            "users:read"
          ]
        }
      }),
      client
    });
    expect(root.textContent).toContain("Explorer directory");
    expect(root.textContent).toContain("Warden Question bank");
    expect(root.textContent).toContain("Audit trail");
    expect(root.textContent).not.toContain("Operations pulse");
    expect(root.textContent).not.toContain("Membership support");
    expect(root.textContent).not.toContain("Dead deliveries");
    expect(root.textContent).toContain(
      "Additional accounts are not shown in this directory."
    );
    // SHELL-04: only the current panel's dataset fetches, not all five.
    // "Explorer directory" is the first tool a moderator holds permission
    // for, so it is the one selected by default.
    expect(client.listAdminUsers).toHaveBeenCalledTimes(1);
    expect(client.listAdminQuestions).not.toHaveBeenCalled();
    expect(client.listAdminAudit).not.toHaveBeenCalled();
    expect(client.getAdminMetrics).not.toHaveBeenCalled();

    // Switching panels fetches on demand, exactly once, and does not
    // re-fetch the panel already visited.
    root
      .querySelector("[data-panel-link='questions']")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(client.listAdminQuestions).toHaveBeenCalledTimes(1);
    });
    expect(client.listAdminUsers).toHaveBeenCalledTimes(1);
    expect(new URL(window.location.href).searchParams.get("panel")).toBe(
      "questions"
    );
  });

  it("renders the complete workbench for an admin", async () => {
    const client = staffClient();
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: {
          role: "admin",
          permissions: [
            "audit:read",
            "export:any",
            "questions:publish",
            "questions:read",
            "questions:write",
            "refunds:issue",
            "users:read",
            "users:roles:write",
            "webhooks:read"
          ]
        }
      }),
      client
    });
    // "Operations pulse" is first in the tool order, so it is the admin's
    // default panel; the other five are nav-link text, not yet rendered.
    expect(root.textContent).toContain("Operations pulse");
    expect(root.textContent).toContain("Membership support");
    expect(root.textContent).toContain("Dead deliveries");
    expect(client.getAdminMetrics).toHaveBeenCalledTimes(1);
    expect(client.listAdminUsers).not.toHaveBeenCalled();
    expect(client.listAdminQuestions).not.toHaveBeenCalled();

    root
      .querySelector("[data-panel-link='users']")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(root.querySelector("[data-action='export-user']")).not.toBeNull();
    });

    root
      .querySelector("[data-panel-link='questions']")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(
        root.querySelector("[data-action='publish-question']")
      ).not.toBeNull();
    });

    root
      .querySelector("[data-panel-link='dead']")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(client.listDeadWebhooks).toHaveBeenCalledTimes(1);
    });
  });

  it("previews the exact reviewed Echo Lens before publication", async () => {
    const client = staffClient();
    await renderAdmin(root, {
      clerk: stubClerk("moderator"),
      loadProfile: async () => ({
        access: {
          role: "moderator",
          permissions: [
            "audit:read",
            "questions:read",
            "questions:write"
          ]
        }
      }),
      client
    });

    const preview = root.querySelector("[data-echo-lens-preview]");
    expect(preview).toBeInstanceOf(HTMLDetailsElement);
    expect(preview?.textContent).toContain("See two groups");
    expect(preview?.textContent).toContain(
      "Two groups of two make four altogether."
    );
    expect(preview?.textContent).toContain("2 rows by 2 columns");
  });

  it("changes a role through a labelled row control", async () => {
    const client = staffClient();
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: {
          role: "admin",
          permissions: [
            "audit:read",
            "users:read",
            "users:roles:write"
          ]
        }
      }),
      client
    });
    const select = root.querySelector("[data-role-user='user_1']");
    const button = root.querySelector("[data-save-role='user_1']");
    expect(select).toBeInstanceOf(HTMLSelectElement);
    expect(button).toBeInstanceOf(HTMLButtonElement);
    if (!(select instanceof HTMLSelectElement) || !(button instanceof HTMLButtonElement)) {
      throw new Error("Expected role controls.");
    }
    select.value = "moderator";
    button.click();
    await vi.waitFor(() => {
      expect(client.updateAdminRole).toHaveBeenCalledWith(
        "user_1",
        "moderator"
      );
    });
  });

  it("exports an Explorer through the permission-gated directory action", async () => {
    const client = staffClient();
    const createObjectUrl = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:admin-export");
    const revokeObjectUrl = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(
        /** @this {HTMLAnchorElement} */
        function clickExport() {
          expect(this.isConnected).toBe(true);
        }
      );
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: {
          role: "admin",
          permissions: ["audit:read", "export:any", "users:read"]
        }
      }),
      client
    });
    const control = root.querySelector("[data-action='export-user']");
    expect(control).toBeInstanceOf(HTMLButtonElement);
    control?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => {
      expect(client.exportAdminUser).toHaveBeenCalledWith("user_1");
      expect(createObjectUrl).toHaveBeenCalledTimes(1);
    });
    await vi.waitFor(() => {
      expect(revokeObjectUrl).toHaveBeenCalledWith("blob:admin-export");
    });
    expect(document.querySelector("a[download]")).toBeNull();
    click.mockRestore();
    createObjectUrl.mockRestore();
    revokeObjectUrl.mockRestore();
  });

  it("keeps a question card visible when deletion fails", async () => {
    const client = staffClient();
    client.deleteAdminQuestion.mockRejectedValue(new Error("Delete failed."));
    Object.defineProperty(window, "confirm", {
      configurable: true,
      value: vi.fn(() => true)
    });
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: {
          role: "admin",
          permissions: [
            "audit:read",
            "questions:publish",
            "questions:read"
          ]
        }
      }),
      client
    });
    const control = root.querySelector("[data-action='delete-question']");
    const card = control?.closest(".admin-record");
    control?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => {
      expect(client.deleteAdminQuestion).toHaveBeenCalledWith("math-1");
    });
    expect(card?.isConnected).toBe(true);
    expect(root.textContent).toContain("Delete failed.");
    Reflect.deleteProperty(window, "confirm");
  });

  it("does not turn a failed membership lookup into a false no-record result", async () => {
    const client = staffClient();
    client.getAdminMembership.mockRejectedValue(
      new Error("Membership lookup unavailable.")
    );
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: {
          role: "admin",
          permissions: ["audit:read", "refunds:issue"]
        }
      }),
      client
    });
    // "Operations pulse" (also refunds:issue) is first in the tool order and
    // is this admin's default panel; membership support needs navigating to.
    root
      .querySelector("[data-panel-link='membership']")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(root.querySelector("[data-form='membership']")).not.toBeNull();
    });
    const form = root.querySelector("[data-form='membership']");
    const input = root.querySelector("[name='membership-user']");
    expect(form).toBeInstanceOf(HTMLFormElement);
    expect(input).toBeInstanceOf(HTMLInputElement);
    if (
      !(form instanceof HTMLFormElement) ||
      !(input instanceof HTMLInputElement)
    ) {
      throw new Error("Expected membership lookup form.");
    }
    input.value = "user_1";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(client.getAdminMembership).toHaveBeenCalledWith("user_1");
      expect(root.textContent).toContain("Membership lookup unavailable.");
    });
    expect(root.textContent).not.toContain(
      "No membership record exists for that Explorer."
    );
  });

  it("US-03.1 disables the refund button with ASD-STE100 copy and refreshes after 202", async () => {
    const client = staffClient();
    client.getAdminMembership.mockResolvedValue({
      membership: {
        userId: "user_1",
        membershipState: "active",
        purchaseStatus: "paid"
      }
    });
    client.issueAdminRefund.mockResolvedValue({ refunded: true });
    Object.defineProperty(window, "confirm", {
      configurable: true,
      value: vi.fn(() => true)
    });
    try {
      await renderAdmin(root, {
        clerk: stubClerk("admin"),
        loadProfile: async () => ({
          access: {
            role: "admin",
            permissions: ["audit:read", "refunds:issue"]
          }
        }),
        client
      });
      root
        .querySelector("[data-panel-link='membership']")
        ?.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true })
        );
      await vi.waitFor(() => {
        expect(root.querySelector("[data-form='membership']")).not.toBeNull();
      });
      const form = /** @type {HTMLFormElement} */ (
        root.querySelector("[data-form='membership']")
      );
      const input = /** @type {HTMLInputElement} */ (
        root.querySelector("[name='membership-user']")
      );
      input.value = "user_1";
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
      await vi.waitFor(() => {
        expect(root.querySelector("[data-action='issue-refund']")).not.toBeNull();
      });

      const refundButton = /** @type {HTMLButtonElement} */ (
        root.querySelector("[data-action='issue-refund']")
      );
      refundButton.click();

      await vi.waitFor(() => {
        expect(client.issueAdminRefund).toHaveBeenCalledTimes(1);
        expect(client.getAdminMembership).toHaveBeenCalledTimes(2);
      });
      const updatedButton = /** @type {HTMLButtonElement} */ (
        root.querySelector("[data-action='issue-refund']")
      );
      expect(updatedButton).toBeInstanceOf(HTMLButtonElement);
      expect(updatedButton.disabled).toBe(true);
      expect(updatedButton.textContent).toBe("Refund started");

      updatedButton.click();
      expect(client.issueAdminRefund).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(window, "confirm");
    }
  });

  it("US-03.5 re-enables the refund button and announces error when refund fails", async () => {
    const client = staffClient();
    client.getAdminMembership.mockResolvedValue({
      membership: {
        userId: "user_1",
        membershipState: "active",
        purchaseStatus: "paid"
      }
    });
    client.issueAdminRefund.mockRejectedValue(new Error("Stripe unavailable."));
    Object.defineProperty(window, "confirm", {
      configurable: true,
      value: vi.fn(() => true)
    });
    try {
      await renderAdmin(root, {
        clerk: stubClerk("admin"),
        loadProfile: async () => ({
          access: {
            role: "admin",
            permissions: ["audit:read", "refunds:issue"]
          }
        }),
        client
      });
      root
        .querySelector("[data-panel-link='membership']")
        ?.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true })
        );
      await vi.waitFor(() => {
        expect(root.querySelector("[data-form='membership']")).not.toBeNull();
      });
      const form = /** @type {HTMLFormElement} */ (
        root.querySelector("[data-form='membership']")
      );
      const input = /** @type {HTMLInputElement} */ (
        root.querySelector("[name='membership-user']")
      );
      input.value = "user_1";
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
      await vi.waitFor(() => {
        expect(root.querySelector("[data-action='issue-refund']")).not.toBeNull();
      });

      const refundButton = /** @type {HTMLButtonElement} */ (
        root.querySelector("[data-action='issue-refund']")
      );
      refundButton.click();

      await vi.waitFor(() => {
        expect(client.issueAdminRefund).toHaveBeenCalledTimes(1);
        expect(root.textContent).toContain("Stripe unavailable.");
      });
      expect(refundButton.disabled).toBe(false);
      expect(refundButton.textContent).toBe("Issue full refund");
    } finally {
      Reflect.deleteProperty(window, "confirm");
    }
  });
});

describe("a tool panel that fails to load", () => {
  it("offers Try again, and the retry fetches again", async () => {
    const client = staffClient();
    client.getAdminMetrics.mockRejectedValueOnce(new Error("Network down"));
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: { role: "admin", permissions: ["audit:read", "refunds:issue"] }
      }),
      client
    });
    await vi.waitFor(() => {
      expect(root.querySelector(".admin-error")).not.toBeNull();
    });
    const retry = [...root.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "Try again"
    );
    expect(retry).toBeDefined();

    retry?.click();
    expect(document.activeElement?.tagName).toBe("H3");
    await vi.waitFor(() => {
      expect(root.querySelector(".admin-metric--hero")).not.toBeNull();
    });
    expect(client.getAdminMetrics).toHaveBeenCalledTimes(2);
    expect(root.querySelector(".admin-error")).toBeNull();
  });

  it("offers Try again when the payload is malformed, and does not keep it", async () => {
    const client = staffClient();
    client.getAdminMetrics.mockResolvedValueOnce(
      /** @type {any} */ ({ unexpected: true })
    );
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: { role: "admin", permissions: ["audit:read", "refunds:issue"] }
      }),
      client
    });
    await vi.waitFor(() => {
      expect(root.querySelector(".admin-error")).not.toBeNull();
    });
    const retry = [...root.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "Try again"
    );
    expect(retry).toBeDefined();

    retry?.click();
    await vi.waitFor(() => {
      expect(root.querySelector(".admin-metric--hero")).not.toBeNull();
    });
    expect(client.getAdminMetrics).toHaveBeenCalledTimes(2);
  });

  it("does not keep a malformed payload that lands after the admin left the panel", async () => {
    const client = staffClient();
    /** @type {(value: any) => void} */
    let resolveMetrics = () => {};
    client.getAdminMetrics.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveMetrics = resolve;
      })
    );
    const rendered = renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: { role: "admin", permissions: ["audit:read", "refunds:issue"] }
      }),
      client
    });
    /** @param {string} id */
    const open = (id) =>
      root
        .querySelector(`[data-panel-link='${id}']`)
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(client.getAdminMetrics).toHaveBeenCalledTimes(1);
    });
    open("membership");
    resolveMetrics({ unexpected: true });
    await rendered;
    await vi.waitFor(() => {
      expect(root.querySelector("[data-form='membership']")).not.toBeNull();
    });

    open("metrics");
    await vi.waitFor(() => {
      expect(root.querySelector(".admin-metric--hero")).not.toBeNull();
    });
    expect(client.getAdminMetrics).toHaveBeenCalledTimes(2);
  });
});

describe("DASH-01 — Operations pulse claims one hero and never fabricates a trend", () => {
  it("gives the daily-count tiles a real delta and leaves snapshot tiles without one", async () => {
    const client = staffClient();
    client.getAdminMetrics.mockResolvedValue({
      metrics: {
        explorers: 50,
        dailyActiveExplorers: 12,
        dailyActiveExplorersYesterday: 9,
        runsStartedToday: 30,
        runsStartedYesterday: 34,
        lifetimeConversions: 4,
        activeMemberships: 6,
        publishedQuestions: 20,
        deadDeliveries: 2
      }
    });
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: { role: "admin", permissions: ["audit:read", "refunds:issue"] }
      }),
      client
    });
    await vi.waitFor(() => {
      expect(root.querySelector(".admin-metric--hero")).not.toBeNull();
    });
    const hero = root.querySelector(".admin-metric--hero");
    expect(hero?.textContent).toContain("Runs started today");
    expect(hero?.textContent).toContain("30");
    // 30 - 34 = a real decline, not hidden as a positive.
    expect(hero?.querySelector(".admin-metric__delta--down")).not.toBeNull();
    expect(hero?.textContent).toContain("-4 vs yesterday (34)");

    const tiles = [...root.querySelectorAll(".admin-metric")];
    const explorersTile = tiles.find((tile) =>
      tile.textContent?.includes("Explorers") &&
      !tile.textContent?.includes("Daily active")
    );
    expect(explorersTile?.querySelector(".admin-metric__delta")).toBeNull();
    expect(explorersTile?.textContent).toContain("All-time");
  });

  it("keeps the delta's color rule undefeated by a bare element selector", () => {
    // A prior version of this file styled the caption as a bare
    // `.admin-metric span`, which — element selectors carry the same
    // specificity regardless of source order — silently beat
    // `.admin-metric__delta--up/--down/--flat` and killed the change
    // indicator's color entirely. jsdom does not apply real CSS cascade,
    // so this is a source check for the shape of the regression rather
    // than a computed-style one.
    const css = readFileSync("src/admin/admin.css", "utf8");
    expect(css).not.toMatch(/^\.admin-metric span \{/m);
    expect(css).toContain(".admin-metric__caption {");
    expect(css).toContain(".admin-metric__delta--up {");
    expect(css).toContain(".admin-metric__delta--down {");
  });
});

describe("SHELL-15 — the theme choice is reachable from the workbench", () => {
  it("adds an Appearance panel with the three theme choices, and applies a change", async () => {
    localStorage.removeItem("echo-maze:theme");
    const client = staffClient();
    await renderAdmin(root, {
      clerk: stubClerk("admin"),
      loadProfile: async () => ({
        access: { role: "admin", permissions: ["audit:read"] }
      }),
      client
    });
    root
      .querySelector("[data-panel-link='settings']")
      ?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    await vi.waitFor(() => {
      expect(root.querySelector("input[name='admin-theme']")).not.toBeNull();
    });
    const radios = [
      ...root.querySelectorAll("input[name='admin-theme']")
    ].filter(
      /** @returns {radio is HTMLInputElement} */
      (radio) => radio instanceof HTMLInputElement
    );
    expect(radios.map((radio) => radio.value)).toEqual([
      "system",
      "light",
      "dark"
    ]);
    const systemRadio = radios.find((radio) => radio.value === "system");
    expect(systemRadio?.checked).toBe(true);

    const darkRadio = radios.find((radio) => radio.value === "dark");
    darkRadio?.click();
    darkRadio?.dispatchEvent(new Event("change", { bubbles: true }));
    expect(localStorage.getItem("echo-maze:theme")).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    document.documentElement.removeAttribute("data-theme");
    localStorage.removeItem("echo-maze:theme");
  });
});

describe("US-09 — Admin and Class dashboards in Field Journal", () => {
  const adminCss = readFileSync("src/admin/admin.css", "utf8");
  const classroomCss = readFileSync("src/classroom/classroom.css", "utf8");

  /** @param {string} css @param {string} selector */
  const ruleBody = (css, selector) => {
    const escaped = selector.replace(/[[\]().*+?]/g, "\\$&");
    const body = css.match(new RegExp(`^${escaped} \\{([^}]*)\\}`, "m"))?.[1];
    if (body === undefined) throw new Error(`missing CSS rule ${selector}`);
    return body;
  };

  it("US-09.1 draws the tool rail as an underline tab strip, not pills", () => {
    const rail = ruleBody(adminCss, ".admin-rail");
    const link = ruleBody(adminCss, ".admin-rail a");
    const current = ruleBody(adminCss, '.admin-rail a[aria-current="page"]');
    expect(rail).not.toMatch(/border-radius|background/);
    expect(link).not.toMatch(/border-radius/);
    expect(current).toMatch(/(?:border-bottom|box-shadow)[^;]*var\(--color-signal\)/);
    expect(current).not.toMatch(/background/);
  });

  it("US-09.1 gives panels and cards a hairline and no blur shadow", () => {
    expect(ruleBody(adminCss, ".admin-panel")).not.toContain("box-shadow");
    expect(ruleBody(adminCss, ".admin-metric")).not.toContain("box-shadow");
    expect(adminCss).not.toContain("--island");
    expect(classroomCss).not.toContain("--island");
  });

  it("US-09.1 keeps the sticky headers solid", () => {
    expect(adminCss).not.toContain("backdrop-filter");
    expect(classroomCss).not.toContain("backdrop-filter");
  });

  it("US-09.2 scrolls the tab strip inside its own row", () => {
    expect(ruleBody(adminCss, ".admin-rail")).toContain("overflow-x: auto");
    expect(ruleBody(adminCss, ".admin-layout")).toContain("min-width: 0");
  });
});

function staffClient() {
  return {
    listAdminUsers: vi.fn(async () => ({
      users: [
        {
          userId: "user_1",
          username: "Nova",
          role: "player",
          membershipState: "none"
        }
      ],
      hasMore: false
    })),
    exportAdminUser: vi.fn(async () => ({ version: 1, data: {} })),
    listAdminQuestions: vi.fn(async () => ({
      questions: [
        {
          id: "math-1",
          levelId: "bright-start",
          difficultyBand: "foundation",
          questionOrdinal: 0,
          versions: [
            {
              version: 1,
              status: "draft",
              content: {
                id: "math-1",
                prompt: "What is 2 + 2?",
                choices: [
                  { id: "a", label: "3" },
                  { id: "b", label: "4" },
                  { id: "c", label: "5" }
                ],
                answerId: "b",
                hint: "Count on.",
                explanation: "Two and two make four.",
                difficultyBand: "foundation",
                difficultyRank: 11,
                topicId: "arithmetic",
                learningObjectiveId: "bright-combine-groups",
                reviewedRevisionId: "database:math-1:v1",
                echoLens: {
                  version: 1,
                  kind: "array",
                  title: "See two groups",
                  reasoning: "Two groups of two make four altogether.",
                  steps: [
                    "Make the first group of two.",
                    "Make the second group of two.",
                    "Count all four."
                  ],
                  visual: {
                    rows: 2,
                    columns: 2,
                    filled: 4
                  }
                }
              }
            }
          ]
        }
      ]
    })),
    listAdminAudit: vi.fn(async () => ({
      events: [
        {
          id: 1,
          actorId: "admin_1",
          actorRole: "admin",
          action: "role.grant",
          resourceType: "user_role",
          resourceId: "user_1",
          createdAt: "2026-01-01T00:00:00.000Z"
        }
      ],
      nextBefore: null
    })),
    getAdminMetrics: vi.fn(async () => ({
      metrics: {
        explorers: 1,
        dailyActiveExplorers: 1,
        dailyActiveExplorersYesterday: 1,
        runsStartedToday: 2,
        runsStartedYesterday: 1,
        lifetimeConversions: 0,
        activeMemberships: 0,
        publishedQuestions: 0,
        deadDeliveries: 0
      }
    })),
    listDeadWebhooks: vi.fn(async () => ({ deliveries: [] })),
    updateAdminRole: vi.fn(async (userId, role) => ({ userId, role })),
    getAdminMembership: vi.fn(async () => ({
      membership: /** @type {Record<string, unknown> | null} */ (null)
    })),
    issueAdminRefund: vi.fn(),
    saveAdminQuestion: vi.fn(),
    publishAdminQuestion: vi.fn(),
    deleteAdminQuestion: vi.fn()
  };
}
