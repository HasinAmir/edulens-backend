import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { DatabaseSync } from "node:sqlite";
import {
  ExtractionError,
  RuleBasedExtractor,
  validateExtraction,
  type NoteExtractor,
} from "./extractor.js";
import { applyUpdate, getProfile, getRecentChanges } from "./profileService.js";

export interface AppOptions {
  db: DatabaseSync;
  extractor?: NoteExtractor;
  maxNoteLength?: number;
}

const studentIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "Student id must be 1-64 letters, numbers, '-' or '_'.");

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown,
) {
  res.status(status).json({
    error: { code, message, ...(details === undefined ? {} : { details }) },
  });
}

export function createApp(options: AppOptions) {
  const { db } = options;
  const extractor = options.extractor ?? new RuleBasedExtractor();
  const maxNoteLength = options.maxNoteLength ?? 1000;

  const noteSchema = z
    .object({
      note: z
        .string({ error: "Field 'note' is required and must be a string." })
        .trim()
        .min(1, "Note must not be empty.")
        .max(maxNoteLength, `Note must be at most ${maxNoteLength} characters.`),
    })
    .strict();

  const app = express();
  app.disable("x-powered-by");
  // Notes are short; a small body limit rejects abuse before parsing.
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  /**
   * POST /students/:id/updates
   * Body: { "note": "I built a Discord bot in TypeScript..." }
   * Creates the student on their first note.
   */
  app.post("/students/:id/updates", async (req: Request, res: Response) => {
    const idResult = studentIdSchema.safeParse(req.params.id);
    if (!idResult.success) {
      return sendError(res, 400, "INVALID_STUDENT_ID", idResult.error.issues[0].message);
    }

    const bodyResult = noteSchema.safeParse(req.body);
    if (!bodyResult.success) {
      return sendError(
        res,
        400,
        "INVALID_NOTE",
        "Request body must be JSON like { \"note\": \"...\" } with a non-empty note.",
        bodyResult.error.issues.map((issue) => issue.message),
      );
    }

    const studentId = idResult.data;
    const note = bodyResult.data.note;

    let extraction;
    try {
      extraction = validateExtraction(await extractor.extract(note));
    } catch (error) {
      if (error instanceof ExtractionError) {
        // The extractor (today rule-based, tomorrow an AI API) gave us
        // something unusable. Save nothing, say so clearly, stay up.
        return sendError(
          res,
          502,
          "EXTRACTION_FAILED",
          "We could not extract structured information from that note. Nothing was saved; please try again.",
        );
      }
      throw error;
    }

    const result = applyUpdate(db, studentId, note, extraction);
    return res.status(result.duplicate ? 200 : 201).json({
      studentId,
      updateId: result.updateId,
      duplicate: result.duplicate,
      ...(result.duplicate
        ? { message: "That exact note was already saved; profile unchanged." }
        : {}),
      extracted: extraction,
      changes: {
        added: result.added,
        removed: result.removed,
        alreadyPresent: result.alreadyPresent,
      },
      profile: result.profile,
    });
  });

  /** GET /students/:id/profile */
  app.get("/students/:id/profile", (req: Request, res: Response) => {
    const idResult = studentIdSchema.safeParse(req.params.id);
    if (!idResult.success) {
      return sendError(res, 400, "INVALID_STUDENT_ID", idResult.error.issues[0].message);
    }

    const profile = getProfile(db, idResult.data);
    if (!profile) {
      return sendError(
        res,
        404,
        "STUDENT_NOT_FOUND",
        `No student with id '${idResult.data}' yet. Send a first note to POST /students/${idResult.data}/updates to create their profile.`,
      );
    }

    return res.json({
      studentId: idResult.data,
      profile,
      recentChanges: getRecentChanges(db, idResult.data),
    });
  });

  app.use((_req, res) => {
    sendError(res, 404, "NOT_FOUND", "That route does not exist. See README.md for the two endpoints.");
  });

  // Malformed JSON and oversized bodies land here instead of crashing.
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const err = error as { type?: string; status?: number };
    if (err?.type === "entity.parse.failed") {
      return sendError(res, 400, "INVALID_JSON", "Request body is not valid JSON.");
    }
    if (err?.type === "entity.too.large") {
      return sendError(res, 413, "BODY_TOO_LARGE", "Request body is too large.");
    }
    console.error(error);
    return sendError(res, 500, "INTERNAL_ERROR", "Something went wrong on the server.");
  });

  return app;
}
