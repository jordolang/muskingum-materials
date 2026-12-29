/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendReviewRequests } from "./send-review-requests";

const mocks = vi.hoisted(() => ({
  findOrders: vi.fn(),
  findTracked: vi.fn(),
  createTracked: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    order: { findMany: mocks.findOrders },
    reviewSubmission: {
      findMany: mocks.findTracked,
      create: mocks.createTracked,
    },
  },
}));
vi.mock("postmark", () => ({
  ServerClient: class {
    sendEmail = mocks.sendEmail;
  },
}));

describe("sendReviewRequests", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("POSTMARK_API_TOKEN", "mock-token");
    vi.stubEnv("REVIEW_REQUEST_DELAY_MINUTES", "10080");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://example.test");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T12:00:00Z"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("works when the unused deliveryAccessChecklist column is absent", async () => {
    mocks.findTracked.mockResolvedValue([{ orderNumber: "TRACKED" }, { orderNumber: null }]);
    mocks.findOrders.mockImplementation(async (query) => {
      // An older Order schema cannot satisfy an implicit all-column select.
      // Model that failure without touching the production database.
      expect(query.select).toEqual({
        orderNumber: true,
        name: true,
        email: true,
        userId: true,
      });
      expect(query.where).toEqual({
        status: "completed",
        completedAt: { lte: new Date("2026-12-22T12:00:00Z"), not: null },
        orderNumber: { notIn: ["TRACKED"] },
      });
      expect(query.orderBy).toEqual({ completedAt: "asc" });
      expect(query.take).toBe(100);
      return [
        { orderNumber: "ELIGIBLE", name: "Test Customer", email: "test@example.test", userId: null },
      ];
    });
    mocks.sendEmail.mockResolvedValue({});
    mocks.createTracked.mockResolvedValue({});

    expect(await sendReviewRequests()).toEqual({ emailsSent: 1, errors: 0 });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      To: "test@example.test",
      TextBody: expect.stringContaining("https://example.test/reviews/submit?order=ELIGIBLE"),
    }));
    expect(mocks.createTracked).toHaveBeenCalledWith({
      data: { userId: undefined, orderNumber: "ELIGIBLE" },
    });
  });
});
