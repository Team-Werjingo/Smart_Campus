import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GROQ_MODEL = "qwen/qwen3.8-27b";
const QUESTION_COUNT = 3;
const MAX_PROVIDER_UNAVAILABLE_RETRIES = 2;

type Question = { question: string; answer: string; alternatives: string[] };
type Action = "challenge" | "submit" | "status";

class ProviderRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function reply(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function isQuestion(value: unknown): value is Question {
  if (!value || typeof value !== "object") return false;
  const question = value as Record<string, unknown>;
  return (
    typeof question.question === "string" &&
    question.question.length >= 10 &&
    question.question.length <= 180 &&
    typeof question.answer === "string" &&
    question.answer.length > 0 &&
    question.answer.length <= 160 &&
    Array.isArray(question.alternatives) &&
    question.alternatives.length <= 5 &&
    question.alternatives.every(
      (alternative) => typeof alternative === "string" && alternative.length <= 160,
    )
  );
}

function asBase64(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function groqJson(
  apiKey: string,
  prompt: string,
  image?: { mimeType: string; data: string },
) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: GROQ_MODEL,
          messages: [
            {
              role: "user",
              content: [
                ...(image
                  ? [
                      {
                        type: "image_url",
                        image_url: {
                          url: `data:${image.mimeType};base64,${image.data}`,
                        },
                      },
                    ]
                  : []),
                { type: "text", text: prompt },
              ],
            },
          ],
          response_format: { type: "json_object" },
          temperature: 0.1,
          max_completion_tokens: 1200,
        }),
      },
    );

    if (response.ok) {
      const result = await response.json();
      const text = result?.choices?.[0]?.message?.content;
      if (typeof text !== "string") {
        throw new Error("Groq returned an empty verification response");
      }
      return JSON.parse(text) as unknown;
    }

    const detail = await response.text();
    console.error("Groq request failed", response.status, detail);
    if (
      (response.status === 502 || response.status === 503 || response.status === 504) &&
      attempt < MAX_PROVIDER_UNAVAILABLE_RETRIES
    ) {
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      continue;
    }
    if (response.status === 429) {
      throw new ProviderRequestError(
        "Verification is temporarily at Groq's request limit. Please try again later.",
        429,
      );
    }
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      throw new ProviderRequestError(
        "The AI service is temporarily busy. Please try ownership verification again in a minute.",
        response.status,
      );
    }
    throw new ProviderRequestError(
      "Could not generate or check verification answers. Please check the function logs.",
      502,
    );
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  try {
    const authorization = request.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return reply({ error: "Authentication required" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      throw new Error("Supabase function environment is incomplete");
    }

    const token = authorization.slice("Bearer ".length);
    const authClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return reply({ error: "Invalid authentication token" }, 401);

    const input = (await request.json()) as {
      action?: unknown;
      lost_id?: unknown;
      found_id?: unknown;
      answers?: unknown;
    };
    if (
      (input.action !== "challenge" &&
        input.action !== "submit" &&
        input.action !== "status") ||
      typeof input.lost_id !== "string" ||
      !UUID_PATTERN.test(input.lost_id) ||
      typeof input.found_id !== "string" ||
      !UUID_PATTERN.test(input.found_id)
    ) {
      return reply({ error: "Expected an action and valid lost/found item IDs" }, 400);
    }
    const action = input.action as Action;
    if (
      action === "submit" &&
      (!Array.isArray(input.answers) ||
        input.answers.length !== QUESTION_COUNT ||
        input.answers.some(
          (answer) => typeof answer !== "string" || !answer.trim() || answer.length > 300,
        ))
    ) {
      return reply({ error: "Enter an answer for each of the three questions." }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: match, error: matchError } = await admin
      .from("score_comparison")
      .select(
        `lost:lost_items!inner(id, user_id, status),
        found:found_items!inner(id, user_id, photo_path, status, kept_with)`,
      )
      .eq("lost_id", input.lost_id)
      .eq("found_id", input.found_id)
      .maybeSingle();
    if (matchError) throw matchError;
    if (!match) return reply({ error: "This suggested match is no longer available." }, 404);

    const row = match as unknown as {
      lost: { id: string; user_id: string; status: string };
      found: {
        id: string;
        user_id: string;
        photo_path: string | null;
        status: string;
        kept_with: string;
      };
    };
    if (row.lost.user_id !== authData.user.id) {
      return reply(
        { error: "Only the owner of the lost-item report can answer this challenge." },
        403,
      );
    }
    const { data: dismissal, error: dismissalError } = await admin
      .from("dismissed_matches")
      .select("lost_id")
      .eq("lost_id", input.lost_id)
      .eq("found_id", input.found_id)
      .maybeSingle();
    if (dismissalError) throw dismissalError;
    if (dismissal) {
      return reply({
        status: "rejected",
        decision_note: "This match has been closed.",
      });
    }
    if (
      row.lost.status !== "open" ||
      row.found.status !== "open" ||
      row.found.kept_with !== "finder" ||
      !row.found.photo_path
    ) {
      return reply({ error: "This item is not available for ownership verification." }, 409);
    }

    const where = {
      lost_id: input.lost_id,
      found_id: input.found_id,
      claimant_id: authData.user.id,
    };
    const { data: initialVerification, error: verificationError } = await admin
      .from("ownership_verifications")
      .select("questions, answer_key, claimant_answers, attempts, status, decision_note")
      .eq("lost_id", input.lost_id)
      .eq("found_id", input.found_id)
      .eq("claimant_id", authData.user.id)
      .maybeSingle();
    if (verificationError) throw verificationError;
    let verification = initialVerification;

    if (action === "status") {
      return reply(
        verification
          ? {
              status: verification.status,
              decision_note: verification.decision_note,
            }
          : { status: "none" },
      );
    }

    if (action === "submit" && !verification) {
      return reply({ error: "Load the ownership questions before submitting answers." }, 409);
    }

    if (!verification) {
      const { data: privateHint, error: hintError } = await admin
        .from("found_item_verification_hints")
        .select("hint")
        .eq("found_id", input.found_id)
        .maybeSingle();
      if (hintError) throw hintError;
      if (!privateHint?.hint) {
        return reply(
          {
            error: "The finder has not added a private ownership clue for this item yet.",
          },
          409,
        );
      }

      const { data: image, error: imageError } = await admin.storage
        .from("report-images")
        .download(row.found.photo_path);
      if (imageError) throw imageError;
      if (!image) throw new Error("Could not load the found-item photo");

      const imageBytes = new Uint8Array(await image.arrayBuffer());
      const groqApiKey = Deno.env.get("GROQ_API_KEY");
      if (!groqApiKey) return reply({ error: "Groq verification is not configured yet." }, 503);
      const generated = (await groqJson(
        groqApiKey,
        `You create ownership-verification challenges for lost property. Inspect the attached found-item photo for context, then use the private finder-provided clue as the source of truth. Generate exactly three concise questions about distinctive details that cannot be answered from the visible photo alone. Each expected answer must be supported by the private clue. Avoid generic object-category questions. Do not ask for personal data. Each question must have one short expected answer and up to three acceptable alternative phrasings. Return only JSON with shape {"questions":[{"question":"...","answer":"...","alternatives":["..."]}]}. Do not include the answers in the question text.\n\nPRIVATE FINDER CLUE (never show to the claimant): ${privateHint.hint}`,
        { mimeType: image.type || "image/jpeg", data: asBase64(imageBytes) },
      )) as { questions?: unknown };
      if (
        !Array.isArray(generated.questions) ||
        generated.questions.length !== QUESTION_COUNT ||
        !generated.questions.every(isQuestion)
      ) {
        throw new Error("Groq did not return three valid verification questions");
      }

      const { error: insertError } = await admin.from("ownership_verifications").upsert(
        {
          ...where,
          questions: generated.questions.map((q) => q.question),
          answer_key: generated.questions,
        },
        { onConflict: "lost_id,found_id", ignoreDuplicates: true },
      );
      if (insertError) throw insertError;

      const reread = await admin
        .from("ownership_verifications")
        .select("questions, answer_key, claimant_answers, attempts, status, decision_note")
        .eq("lost_id", input.lost_id)
        .eq("found_id", input.found_id)
        .eq("claimant_id", authData.user.id)
        .single();
      if (reread.error) throw reread.error;
      verification = reread.data;
    }

    if (verification.status === "verified" || verification.status === "rejected") {
      return reply({
        status: verification.status,
        decision_note: verification.decision_note,
      });
    }
    if (verification.status === "awaiting_finder") {
      return reply({ status: "awaiting_finder" });
    }

    if (action === "challenge") {
      const questions = verification.questions;
      if (!Array.isArray(questions) || questions.length !== QUESTION_COUNT) {
        throw new Error("Stored verification questions are invalid");
      }
      return reply({
        status: "pending",
        questions,
      });
    }

    if (verification.status !== "pending") {
      return reply({ error: "This ownership claim cannot accept answers in its current state." }, 409);
    }
    const { data: submitted, error: submitError } = await admin
      .from("ownership_verifications")
      .update({
        claimant_answers: (input.answers as string[]).map((answer) => answer.trim()),
        status: "awaiting_finder",
      })
      .eq("lost_id", input.lost_id)
      .eq("found_id", input.found_id)
      .eq("claimant_id", authData.user.id)
      .eq("status", "pending")
      .select("status")
      .maybeSingle();
    if (submitError) throw submitError;
    if (!submitted) {
      const { data: latest, error: latestError } = await admin
        .from("ownership_verifications")
        .select("status")
        .eq("lost_id", input.lost_id)
        .eq("found_id", input.found_id)
        .eq("claimant_id", authData.user.id)
        .single();
      if (latestError) throw latestError;
      return reply({ status: latest.status });
    }
    return reply({
      status: "awaiting_finder",
    });
  } catch (error) {
    console.error("ownership-verification failed", error);
    return reply(
      {
        error: error instanceof Error ? error.message : "Could not complete verification.",
      },
      error instanceof ProviderRequestError ? error.status : 500,
    );
  }
});
