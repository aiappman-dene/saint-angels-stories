/**
 * Shared Gemini platform client for server-side AI calls.
 * Uses Google Cloud ADC/IAM only; consumer API keys are intentionally unsupported.
 */
import { GoogleGenAI } from "@google/genai";

export function vertexProject() {
  return String(process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT_ID || "").trim();
}

export function isVertexConfigured() {
  return Boolean(vertexProject());
}

export function createVertexClient(options = {}) {
  const project = vertexProject();
  if (!project) throw new Error("AI_UNCONFIGURED");
  return new GoogleGenAI({
    enterprise: true,
    project,
    location: process.env.GOOGLE_CLOUD_LOCATION || "global",
    ...options,
  });
}
