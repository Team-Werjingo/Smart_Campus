import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetUser,
  mockInvoke,
  mockProfileSelectMaybeSingle,
  mockProfileUpdateEq,
  mockStorageFrom,
  mockStorageCreateSignedUrls,
  mockStorageUpload,
  mockStorageRemove,
  mockCompressImage,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockInvoke: vi.fn(),
  mockProfileSelectMaybeSingle: vi.fn(),
  mockProfileUpdateEq: vi.fn(),
  mockStorageFrom: vi.fn(),
  mockStorageCreateSignedUrls: vi.fn(),
  mockStorageUpload: vi.fn(),
  mockStorageRemove: vi.fn(),
  mockCompressImage: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: "/dashboard" }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: mockGetUser,
      signOut: vi.fn(),
    },
    functions: {
      invoke: mockInvoke,
    },
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: mockProfileSelectMaybeSingle,
        })),
      })),
      update: vi.fn((payload: unknown) => ({
        eq: (column: string, value: string) => mockProfileUpdateEq(payload, column, value),
      })),
    })),
    storage: {
      from: (bucket: string) => mockStorageFrom(bucket),
    },
  },
}));

vi.mock("@/lib/image-compression", () => ({
  compressImage: mockCompressImage,
}));

import { AppNav } from "@/components/AppNav";
import { AVATAR_BUCKET, IMAGE_BUCKET, signedUrls } from "@/lib/items";

async function waitForCondition(assertion: () => void, timeoutMs = 2000) {
  const start = Date.now();
  while (true) {
    try {
      assertion();
      return;
    } catch (error) {
      if (Date.now() - start >= timeoutMs) throw error;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
  }
}

describe("profile avatar upload and signedUrls", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:compressed-avatar"),
      revokeObjectURL: vi.fn(),
    });

    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-123", email: "student@iba.edu.pk" } },
    });
    mockInvoke.mockResolvedValue({ error: null });
    mockProfileSelectMaybeSingle.mockResolvedValue({
      data: {
        full_name: "Ada Lovelace",
        role: "user",
        avatar_path: "user-123/old-avatar.jpg",
      },
      error: null,
    });
    mockProfileUpdateEq.mockResolvedValue({ error: null });
    mockStorageCreateSignedUrls.mockResolvedValue({
      data: [{ path: "user-123/old-avatar.jpg", signedUrl: "https://example.test/old.jpg" }],
    });
    mockStorageUpload.mockResolvedValue({ error: null });
    mockStorageRemove.mockResolvedValue({ error: null });
    mockStorageFrom.mockImplementation(() => ({
      createSignedUrls: mockStorageCreateSignedUrls,
      upload: mockStorageUpload,
      remove: mockStorageRemove,
    }));
  });

  afterEach(() => {
    container.remove();
    document.body.innerHTML = "";
  });

  it("requests signed URLs from the specified storage bucket", async () => {
    const urls = await signedUrls(["user-123/old-avatar.jpg"], AVATAR_BUCKET);

    expect(mockStorageFrom).toHaveBeenCalledWith(AVATAR_BUCKET);
    expect(urls).toEqual({ "user-123/old-avatar.jpg": "https://example.test/old.jpg" });

    await signedUrls(["user-123/report.jpg"]);
    expect(mockStorageFrom).toHaveBeenCalledWith(IMAGE_BUCKET);
  });

  it("compresses and uploads a new profile picture and updates profiles", async () => {
    const rawFile = new File(["raw-image"], "photo.png", { type: "image/png" });
    const compressedFile = new File(["compressed"], "photo.jpg", { type: "image/jpeg" });
    mockCompressImage.mockResolvedValue(compressedFile);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <AppNav />
        </QueryClientProvider>,
      );
    });

    let accountButton: HTMLButtonElement | null = null;
    await waitForCondition(() => {
      accountButton = container.querySelector('button[aria-label="Account"]');
      expect(accountButton).not.toBeNull();
    });

    await act(async () => {
      accountButton!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });

    let editProfileItem: HTMLElement | undefined;
    await waitForCondition(() => {
      editProfileItem = Array.from(document.body.querySelectorAll('[role="menuitem"]')).find((el) =>
        el.textContent?.includes("Edit profile"),
      ) as HTMLElement | undefined;
      expect(editProfileItem).toBeDefined();
    });

    await act(async () => {
      editProfileItem!.click();
    });

    let fileInput: HTMLInputElement | null = null;
    await waitForCondition(() => {
      fileInput = document.body.querySelector<HTMLInputElement>("#profile-avatar");
      expect(fileInput).not.toBeNull();
    });

    await act(async () => {
      Object.defineProperty(fileInput!, "files", {
        configurable: true,
        value: [rawFile],
      });
      fileInput!.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await waitForCondition(() => {
      expect(mockCompressImage).toHaveBeenCalledWith(rawFile);
    });

    const nameInput = document.body.querySelector<HTMLInputElement>("#profile-name")!;
    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      valueSetter.call(nameInput, "Ada Byron");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
      nameInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const form = nameInput.closest("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    await waitForCondition(() => {
      expect(mockStorageFrom).toHaveBeenCalledWith(AVATAR_BUCKET);
      expect(mockStorageUpload).toHaveBeenCalledTimes(1);
    });

    const uploadCall = mockStorageUpload.mock.calls[0];
    expect(uploadCall).toBeDefined();
    const [uploadedPath, uploadedFile, uploadOptions] = uploadCall!;
    expect(uploadedPath).toMatch(/^user-123\/[0-9a-f-]+\.jpg$/i);
    expect(uploadedFile).toBe(compressedFile);
    expect(uploadOptions).toEqual({ contentType: "image/jpeg", upsert: false });

    await waitForCondition(() => {
      expect(mockProfileUpdateEq).toHaveBeenCalledWith(
        { full_name: "Ada Byron", avatar_path: uploadedPath },
        "id",
        "user-123",
      );
      expect(mockStorageRemove).toHaveBeenCalledWith(["user-123/old-avatar.jpg"]);
    });

    await act(async () => {
      root.unmount();
    });
  });
});
