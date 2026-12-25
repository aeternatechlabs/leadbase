// Placeholder until scripts/build-districts.mjs runs on data.gov.in's "All India Pincode Directory
// till last month" file, which replaces this file. Until then targeting offers whole states only.
import type { states } from "./india.js";

/** Districts in each state (OUTREACH-BLUEPRINT §3.4), for the targeting forms. */
export const districtsByState: Partial<Record<keyof typeof states, readonly string[]>> = {};
