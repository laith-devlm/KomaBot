// @vitest-environment happy-dom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadLocale, setLocale, t } from "@/lib/i18n";
import { accountActionMessage, ManagedAccountProvider, managedAccountSignedIn } from "./settings/managed-account";
import { SidebarProfileMenu } from "./SidebarProfileMenu";
import { SettingsModal } from "./SettingsModal";
import type { CompanionAccountState } from "../types/komabot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/state/store", async (original) => {
  const actual = await original<typeof import("@/state/store")>();
  const state = { ...actual.initialState, appSettingsSection: "account" as const, config: { rooms: {}, profile: { name: "Fixture profile", email: "profile@example.test", avatarUrl: "/app-icon.svg" } } };
  const dispatch = vi.fn();
  return { ...actual, api: vi.fn(() => new Promise(() => {})), useStore: () => ({ state, dispatch }) };
});
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));

const signedOut: CompanionAccountState = { available: true, status: "signed-out" };
const provisionError: CompanionAccountState = {
  available: true,
  status: "error",
  email: "person@example.com",
  message: "Managed secure access is not available right now. Local pairing still works.",
};

function accountBridge() {
  return {
    state: vi.fn().mockResolvedValue(signedOut),
    requestCode: vi.fn(),
    verifyCode: vi.fn(),
    retry: vi.fn(),
    prepare: vi.fn(),
    signOut: vi.fn().mockResolvedValue(signedOut),
  };
}

let root: Root | null = null;

beforeEach(() => {
  setLocale("en");
  document.body.innerHTML = "";
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ kind: "loopback" })));
});

afterEach(async () => {
  if (root) await act(async () => { root?.unmount(); });
  root = null;
  document.body.innerHTML = "";
  delete (window as { komabot?: unknown }).komabot;
  vi.unstubAllGlobals();
});

const typeInto = (field: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
};

it("keeps the account service's own words and a stored session", () => {
  expect(accountActionMessage(
    new Error("Error invoking remote method 'companion-account:request-code': Enter a valid email address."),
    "fallback",
  )).toBe("Enter a valid email address.");
  expect(accountActionMessage(new Error("line\nstack"), "fallback")).toBe("fallback");
  expect(managedAccountSignedIn(provisionError)).toBe(true);
  expect(managedAccountSignedIn(signedOut)).toBe(false);
  expect(managedAccountSignedIn({ available: true, status: "ready", email: "person@example.com" })).toBe(true);
});

const accountIdentity = () => document.querySelector('nav [data-settings-page="account"] > span:nth-child(2)')!;
const accountCard = () => document.querySelector('[data-settings-block="komabot-account"]')!;
const profileHeader = () => document.querySelector('[data-menu-key="account"]')!;
const profileTrigger = () => document.querySelector<HTMLButtonElement>('[aria-haspopup="menu"][aria-label="Fixture profile"]')!;
const emailToggle = () => accountCard().querySelector<HTMLButtonElement>("button[aria-controls]")!;
const click = (button: HTMLButtonElement) => act(async () => { button.click(); });
const cloudBridge = () => ({
  state: vi.fn().mockResolvedValue({ status: "signed-out" }),
  onState: () => () => {},
  signInStart: vi.fn(), begin: vi.fn(), signOut: vi.fn(),
});

async function renderSurfaces({ settings = true, profile = false } = {}) {
  if (!root) {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => { root!.render(createElement(ManagedAccountProvider, null, createElement(Fragment, null,
    profile && createElement(SidebarProfileMenu, {}), settings && createElement(SettingsModal)))); });
}

it("keeps the Settings identity in sync with the managed account across sign-in, reopening and sign-out, even when Cloud is signed out", async () => {
  const account = accountBridge();
  const cloud = cloudBridge();
  account.requestCode
    .mockRejectedValueOnce(new Error("Error invoking remote method 'companion-account:request-code': Enter a valid email address."))
    .mockResolvedValueOnce({ ...signedOut, email: "person@example.com" });
  account.verifyCode.mockResolvedValueOnce(provisionError);
  Object.assign(window, { komabot: { companionAccount: account, cloudAccount: cloud } });
  await renderSurfaces({ settings: false, profile: true });
  await click(profileTrigger());
  expect(profileHeader().textContent).toContain("Fixture profileNot signed in");
  await renderSurfaces({ profile: true });
  expect(accountIdentity().textContent).toBe("Your accountFixture profile");
  const open = document.querySelector<HTMLButtonElement>("[data-komabot-account]")!;
  expect(open.textContent).toBe("Sign in");
  await act(async () => { open.click(); });
  expect(document.body.textContent).toContain("Sign in to KomaBot");
  expect(document.body.textContent).not.toContain("KomaBot Cloud");
  expect(document.body.textContent).not.toContain("Continue in browser");
  const email = document.querySelector<HTMLInputElement>("#cloud-add-email")!;
  await act(async () => { typeInto(email, "Person@Example.com"); });
  const send = () => [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("Send code"))!;
  await act(async () => { send().click(); await account.requestCode.mock.results[0]!.value.catch(() => {}); });
  expect(account.requestCode).toHaveBeenCalledWith("person@example.com");
  expect(document.body.textContent).toContain("Enter a valid email address.");
  expect(document.body.textContent).not.toContain("Couldn't reach KomaBot Cloud.");
  expect(cloud.signInStart).not.toHaveBeenCalled();
  expect(cloud.begin).not.toHaveBeenCalled();
  await act(async () => { send().click(); await account.requestCode.mock.results[1]!.value; });
  expect(document.body.textContent).toContain("person@example.com");
  const digit = document.querySelector<HTMLInputElement>("[aria-label='Digit 1 of 8']")!;
  await act(async () => { typeInto(digit, "12345678"); await account.verifyCode.mock.results[0]!.value; });
  expect(account.verifyCode).toHaveBeenCalledWith("person@example.com", "12345678");
  expect(account.prepare).not.toHaveBeenCalled();
  expect(account.retry).not.toHaveBeenCalled();
  expect(document.querySelector("[data-cloud-add-dialog]")).toBeNull();
  expect(profileHeader().textContent).toContain("Fixture profileSigned in");
  expect(accountIdentity().textContent).toBe("Your accountFixture profile");
  expect(accountCard().textContent).toContain("Fixture profileSigned in");
  expect(accountCard().textContent).toContain("••••@••••");
  expect(accountCard().textContent).toContain("Managed secure access is not available right now. Local pairing still works.");
  expect(document.body.innerHTML).not.toContain("person@example.com");

  expect(emailToggle().getAttribute("aria-label")).toBe("Reveal: Email address");
  await click(emailToggle());
  expect(accountCard().textContent).toContain("person@example.com");
  expect(emailToggle().getAttribute("aria-label")).toBe("Hide: Email address");
  await click(emailToggle());
  expect(document.body.innerHTML).not.toContain("person@example.com");

  await click(emailToggle());
  account.state.mockResolvedValue(provisionError);
  await renderSurfaces({ settings: false, profile: true });
  await renderSurfaces({ profile: true });
  expect(accountIdentity().textContent).toBe("Your accountFixture profile");
  expect(document.body.innerHTML).not.toContain("person@example.com");

  await click(emailToggle());
  account.state.mockResolvedValue({ ...provisionError, email: "another@example.com" });
  await click(profileTrigger());
  await click(profileTrigger());
  expect(accountCard().textContent).toContain("••••@••••");
  expect(document.body.innerHTML).not.toMatch(/(?:person|another)@example\.com/);

  const signOut = [...document.querySelectorAll("button")].find((button) => button.textContent === "Sign out")!;
  await act(async () => { signOut.click(); });
  const confirm = document.querySelector<HTMLButtonElement>("[data-sign-out-confirm]")!;
  await act(async () => { confirm.click(); await account.signOut.mock.results[0]!.value; });
  expect(account.signOut).toHaveBeenCalledOnce();
  expect(cloud.signOut).not.toHaveBeenCalled();
  expect(document.querySelector("[data-komabot-account]")?.textContent).toBe("Sign in");
  expect(accountIdentity().textContent).toBe("Your accountFixture profile");
  expect(profileHeader().textContent).toContain("Fixture profileNot signed in");
});

it("masks the separate Cloud account email when the managed account bridge is absent", async () => {
  const cloud = cloudBridge();
  cloud.state.mockResolvedValue({ status: "connected", account: { id: "cloud", email: "cloud@example.com" } });
  Object.assign(window, { komabot: { cloudAccount: cloud } });
  await renderSurfaces();
  expect(accountIdentity().textContent).toBe("Your accountFixture profile");
  expect(accountCard().textContent).toContain("Fixture profileSigned in");
  expect(document.body.innerHTML).not.toContain("cloud@example.com");
  await click(emailToggle());
  expect(accountCard().textContent).toContain("cloud@example.com");
});

it.each([["en", "ltr"], ["ar", "rtl"]])("follows the rendered group order with the keyboard in %s", async (locale, direction) => {
  expect(await loadLocale(locale)).toBe(locale);
  const account = accountBridge();
  account.state.mockResolvedValue(provisionError);
  Object.assign(window, { komabot: { companionAccount: account, cloudAccount: cloudBridge() } });
  await renderSurfaces();
  expect(document.documentElement.dir).toBe(direction);
  expect(accountIdentity().textContent).toBe(t("settings.page.account") + "Fixture profile");
  const address = () => document.getElementById(emailToggle().getAttribute("aria-controls")!)!;
  expect(address().dir).toBe("ltr");
  expect(address().textContent).toBe("••••@••••");
  expect(emailToggle().getAttribute("aria-label")).toBe(`${t("connectionDetail.reveal")}: ${t("email.address")}`);
  const search = document.querySelector<HTMLInputElement>("[data-settings-search]")!;
  const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const focusedPage = () => (document.activeElement as HTMLElement).dataset.settingsPage;
  search.focus();
  press("ArrowDown");
  expect(focusedPage()).toBe("overview");
  document.querySelector<HTMLButtonElement>('nav [data-settings-page="data"]')!.focus();
  press("ArrowDown");
  expect(focusedPage()).toBe("app");
  press("End");
  expect(focusedPage()).toBe("plan");
  press("ArrowUp");
  expect(focusedPage()).toBe("account");
});

it("does not fall back to Cloud or a local profile while the managed snapshot is pending or unreadable", async () => {
  const account = accountBridge();
  const current = Promise.withResolvers<CompanionAccountState>();
  account.state.mockReturnValue(current.promise);
  Object.assign(window, { komabot: { companionAccount: account, cloudAccount: cloudBridge() } });
  await renderSurfaces({ profile: true });
  await click(profileTrigger());
  expect(profileHeader().textContent).toContain("Fixture profileChecking…");
  expect(accountIdentity().textContent).toBe("Your accountFixture profile");
  expect(accountCard().textContent).toContain("Checking…");
  expect(document.querySelector("[data-komabot-account]")).toBeNull();

  await act(async () => { current.reject(new Error("Account bridge unavailable")); });
  expect(profileHeader().textContent).toContain("Fixture profileStatus unavailable");
  expect(accountCard().textContent).toContain("Status unavailable");
  expect(document.querySelector("[data-komabot-account]")).toBeNull();
  const refresh = [...document.querySelectorAll("button")].find((button) => button.textContent === "Refresh")!;
  account.state.mockResolvedValue(provisionError);
  await click(refresh);
  expect(profileHeader().textContent).toContain("Fixture profileSigned in");
  expect(accountCard().textContent).toContain("Fixture profileSigned in");
  expect(document.body.innerHTML).not.toContain("person@example.com");
});
