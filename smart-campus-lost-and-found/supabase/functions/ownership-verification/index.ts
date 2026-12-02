import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GEMINI_MODEL = "gemini-3.8-flash";
const QUESTION_COUNT = 3;

type Question = { question: string; answer: string; alternatives: string[] };
type Action = "challenge" | "submit";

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

async function geminiJson(
  apiKey: string,
  prompt: string,
  image?: { mimeType: string; data: string },
) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              ...(image ? [{ inline_data: { mime_type: image.mimeType, data: image.data } }] : []),
              { text: prompt },
            ],
          },
        ],
        generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
      }),
    },
  );
  if (!response.ok) {
    const detail = await response.text();
    console.error("Gemini request failed", response.status, detail);
    throw new Error(
      response.status === 429
        ? "Verification is temporarily at its free-tier request limit. Please try again later."
        : "Could not generate or check verification answers.",
    );
  }

  const result = await response.json();
  const text = result?.candidates?.[0]?.content?.parts?.find(
    (part: { text?: unknown }) => typeof part.text === "string",
  )?.text;
  if (typeof text !== "string") throw new Error("Gemini returned an empty verification response");
  return JSON.parse(text) as unknown;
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
    const geminiApiKey = Deno.env.get("GEMINI_API_KEY");
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      throw new Error("Supabase function environment is incomplete");
    }
    if (!geminiApiKey) return reply({ error: "Gemini verification is not configured yet." }, 503);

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
      (input.action !== "challenge" && input.action !== "submit") ||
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
        found:found_items!inner(id, photo_path, status, kept_with)`,
      )
      .eq("lost_id", input.lost_id)
      .eq("found_id", input.found_id)
      .maybeSingle();
    if (matchError) throw matchError;
    if (!match) return reply({ error: "This suggested match is no longer available." }, 404);

    const row = match as unknown as {
      lost: { id: string; user_id: string; status: string };
      found: { id: string; photo_path: string | null; status: string; kept_with: string };
    };
    if (row.lost.user_id !== authData.user.id) {
      return reply(
        { error: "Only the owner of the lost-item report can answer this challenge." },
        403,
      );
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
    let { data: verification, error: verificationError } = await admin
      .from("ownership_verifications")
      .select("questions, answer_key, attempts, status")
      .eq("lost_id", input.lost_id)
      .eq("found_id", input.found_id)
      .eq("claimant_id", authData.user.id)
      .maybeSingle();
    if (verificationError) throw verificationError;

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
      const generated = (await geminiJson(
        geminiApiKey,
        `You create ownership-verification challenges for lost property. Inspect the attached found-item photo for context, then use the private finder-provided clue as the source of truth. Generate exactly three concise questions about distinctive details that cannot be answered from the visible photo alone. Each expected answer must be supported by the private clue. Avoid generic object-category questions. Do not ask for personal data. Each question must have one short expected answer and up to three acceptable alternative phrasings. Return only JSON with shape {"questions":[{"question":"...","answer":"...","alternatives":["..."]}]}. Do not include the answers in the question text.\n\nPRIVATE FINDER CLUE (never show to the claimant): ${privateHint.hint}`,
        { mimeType: image.type || "image/jpeg", data: asBase64(imageBytes) },
      )) as { questions?: unknown };
      if (
        !Array.isArray(generated.questions) ||
        generated.questions.length !== QUESTION_COUNT ||
        !generated.questions.every(isQuestion)
      ) {
        throw new Error("Gemini did not return three valid verification questions");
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
        .select("questions, answer_key, attempts, status")
        .eq("lost_id", input.lost_id)
        .eq("found_id", input.found_id)
        .eq("claimant_id", authData.user.id)
        .single();
      if (reread.error) throw reread.error;
      verification = reread.data;
    }

    if (verification.status === "verified") {
      return reply({
        status: "verified",
        attempts: verification.attempts,
        attempts_left: 3 - verification.attempts,
      });
    }
    if (verification.status === "locked") {
      return reply({ status: "locked", attempts: verification.attempts, attempts_left: 0 });
    }

    if (action === "challenge") {
      const questions = verification.questions;
      if (!Array.isArray(questions) || questions.length !== QUESTION_COUNT) {
        throw new Error("Stored verification questions are invalid");
      }
      return reply({
        status: "pending",
        questions,
        attempts: verification.attempts,
        attempts_left: 3 - verification.attempts,
      });
    }

    const answerKey = verification.answer_key;
    if (!Array.isArray(answerKey) || !answerKey.every(isQuestion)) {
      throw new Error("Stored verification answer key is invalid");
    }
    const graded = (await geminiJson(
      geminiApiKey,
      `Judge whether a claimant's three short answers match the expected visual facts. Treat the expected answer and listed alternatives as correct; accept unambiguous synonyms or equivalent wording. Do not infer facts not in the expected answer. Mark each answer "correct", "incorrect", or "uncertain". An answer is correct only when it clearly identifies the detail. Return only JSON: {"grades":["correct|incorrect|uncertain","correct|incorrect|uncertain","correct|incorrect|uncertain"]}. Questions and expected answers are private; never return or repeat them.\n\nPRIVATE CHALLENGE AND CLAIMANT ANSWERS:\n${JSON.stringify(
        answerKey.map((item, index) => ({
          question: item.question,
          expected_answer: item.answer,
          acceptable_alternatives: item.alternatives,
          claimant_answer: (input.answers as string[])[index].trim(),
        })),
      )}`,
    )) as { grades?: unknown };
    if (
      !Array.isArray(graded.grades) ||
      graded.grades.length !== QUESTION_COUNT ||
      graded.grades.some((entry) => !["correct", "incorrect", "uncertain"].includes(String(entry)))
    ) {
      throw new Error("Gemini returned an invalid answer assessment");
    }

    const passed = graded.grades.every((entry) => entry === "correct");
    const { data: attempt, error: attemptError } = await admin
      .rpc("record_ownership_attempt", {
        p_lost_id: input.lost_id,
        p_found_id: input.found_id,
        p_claimant_id: authData.user.id,
        p_passed: passed,
      })
      .single();
    if (attemptError) throw attemptError;
    const result = attempt as { attempts: number; status: string };
    return reply({
      status: result.status,
      passed: result.status === "verified",
      attempts: result.attempts,
      attempts_left: Math.max(0, 3 - result.attempts),
    });
  } catch (error) {
    console.error("ownership-verification failed", error);
    return reply(
      {
        error: error instanceof Error ? error.message : "Could not complete verification.",
      },
      500,
    );
  }
});
