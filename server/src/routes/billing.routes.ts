import express, { Router } from "express";
import { z } from "zod";
import * as billing from "../controllers/billing.controller.js";
import { requireConfirmed } from "../middlewares/auth.js";
import { validate } from "../middlewares/validate.js";
import { limit } from "../middlewares/rateLimit.js";

// Stripe calls this; mounted before express.json() so the signature can be checked against the raw bytes
export const billingWebhook = Router();
billingWebhook.post("/", express.raw({ type: "application/json", limit: "1mb" }), billing.webhook);

// /api/billing — the plans list is public (landing page); everything else needs a confirmed account
export const billingRoutes = Router();
billingRoutes.get("/plans", limit(60), billing.plans);
billingRoutes.use(requireConfirmed);
billingRoutes.get("/", limit(30), billing.overview);
billingRoutes.post("/checkout", limit(10), validate({ body: z.object({ plan: z.enum(["PRO", "BUSINESS"]).default("PRO"), interval: z.enum(["month", "year"]) }) }), billing.checkout);
billingRoutes.post(
  "/portal",
  limit(10),
  validate({
    body: z.object({
      action: z.enum(["manage", "cancel", "switch", "card"]).default("manage"),
      plan: z.enum(["PRO", "BUSINESS"]).optional(),
      interval: z.enum(["month", "year"]).default("month"),
    }),
  }),
  billing.portal,
);
billingRoutes.post("/renew", limit(10), billing.renew);
const planChoice = { plan: z.enum(["PRO", "BUSINESS"]), interval: z.enum(["month", "year"]) };
billingRoutes.get("/change-preview", limit(30), validate({ query: z.object(planChoice) }), billing.previewChange);
billingRoutes.post("/change", limit(10), validate({ body: z.object({ ...planChoice, prorationDate: z.number().int().positive().optional() }) }), billing.change);
billingRoutes.post(
  "/cancel",
  limit(10),
  validate({
    body: z.object({
      reason: z.enum(["too_expensive", "missing_features", "unused", "switched_service", "too_complex", "low_quality", "customer_service", "other"]).optional(),
      comment: z.string().trim().max(500).optional(),
    }),
  }),
  billing.cancel,
);
