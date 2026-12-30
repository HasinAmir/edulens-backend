import { z } from "zod";

/**
 * The shape every extractor must produce, whether it is the local
 * rule-based one below or a real AI API (Gemini / OpenRouter) later.
 * The API never trusts this shape blindly: whatever an extractor
 * returns is run through `validateExtraction` before it can touch
 * the database.
 */
export interface Extraction {
  skills: string[];
  interests: string[];
  experiences: string[];
  goals: string[];
  removedSkills: string[];
  removedInterests: string[];
  removedExperiences: string[];
  removedGoals: string[];
}

export interface NoteExtractor {
  /** May return an object, or a JSON string as many AI APIs do. */
  extract(note: string): Promise<unknown> | unknown;
}

export class ExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExtractionError";
  }
}

const itemList = z
  .array(z.string().trim().min(1).max(80))
  .max(20)
  .default([]);

const extractionSchema = z
  .object({
    skills: itemList,
    interests: itemList,
    experiences: itemList,
    goals: itemList,
    removedSkills: itemList,
    removedInterests: itemList,
    removedExperiences: itemList,
    removedGoals: itemList,
  })
  .strict();

function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(value);
    }
  }
  return out;
}

/**
 * Turn untrusted extractor output into a safe Extraction, or throw
 * ExtractionError. Handles the two ways an AI response usually breaks:
 * it is not valid JSON at all, or it is JSON with the wrong shape.
 */
export function validateExtraction(raw: unknown): Extraction {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ExtractionError("Extractor returned text that is not valid JSON.");
    }
  }
  const result = extractionSchema.safeParse(parsed);
  if (!result.success) {
    throw new ExtractionError(
      "Extractor returned JSON that does not match the expected profile shape.",
    );
  }
  const data = result.data;
  return {
    skills: dedupe(data.skills),
    interests: dedupe(data.interests),
    experiences: dedupe(data.experiences),
    goals: dedupe(data.goals),
    removedSkills: dedupe(data.removedSkills),
    removedInterests: dedupe(data.removedInterests),
    removedExperiences: dedupe(data.removedExperiences),
    removedGoals: dedupe(data.removedGoals),
  };
}

/* ------------------------------------------------------------------ */
/* Rule-based extractor (default: free, offline, no API key)           */
/* ------------------------------------------------------------------ */

/** Canonical name -> spellings that should match it. */
const SKILLS: Record<string, string[]> = {
  TypeScript: ["typescript"],
  JavaScript: ["javascript"],
  Python: ["python"],
  Java: ["java"],
  "C++": ["c++"],
  "C#": ["c#"],
  Go: ["golang"],
  Rust: ["rust"],
  SQL: ["sql"],
  PostgreSQL: ["postgresql", "postgres"],
  MongoDB: ["mongodb", "mongo"],
  SQLite: ["sqlite"],
  "Node.js": ["node.js", "nodejs", "node"],
  Express: ["express.js", "express"],
  React: ["react.js", "react"],
  "Next.js": ["next.js", "nextjs"],
  FastAPI: ["fastapi"],
  Django: ["django"],
  Flutter: ["flutter"],
  Kotlin: ["kotlin"],
  Swift: ["swift"],
  Docker: ["docker"],
  Git: ["git", "github"],
  HTML: ["html"],
  CSS: ["css"],
  PyTorch: ["pytorch"],
  TensorFlow: ["tensorflow"],
  "Machine Learning": ["machine learning"],
  "Computer Vision": ["computer vision"],
  "Data Analysis": ["data analysis"],
  AWS: ["aws", "amazon web services"],
  Firebase: ["firebase"],
  "REST APIs": ["rest api", "rest apis", "restful api"],
};

const INTERESTS: Record<string, string[]> = {
  Biology: ["biology"],
  Chemistry: ["chemistry"],
  Physics: ["physics"],
  Mathematics: ["mathematics", "maths", "math"],
  Robotics: ["robotics"],
  Music: ["music"],
  Football: ["football", "soccer"],
  Basketball: ["basketball"],
  Chess: ["chess"],
  Photography: ["photography"],
  Design: ["design", "ui/ux"],
  "Data Science": ["data science"],
  "Artificial Intelligence": ["artificial intelligence"],
  "Web Development": ["web development"],
  "Mobile Development": ["mobile development", "app development"],
  "Game Development": ["game development"],
  Cybersecurity: ["cybersecurity", "cyber security"],
  Entrepreneurship: ["entrepreneurship", "startups", "startup"],
  Astronomy: ["astronomy"],
  Writing: ["writing"],
};

const REMOVAL_PATTERN =
  /\b(dropped|drop|quit|quitting|left|leaving|stopped|stop|gave up|giving up|no longer|not interested in|lost interest in|changed my mind about)\b/i;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesDictionary(
  clause: string,
  dictionary: Record<string, string[]>,
): string[] {
  const found: string[] = [];
  for (const [canonical, spellings] of Object.entries(dictionary)) {
    for (const spelling of spellings) {
      const pattern = new RegExp(
        `(^|[^a-z0-9+#])${escapeRegExp(spelling)}([^a-z0-9+#]|$)`,
        "i",
      );
      if (pattern.test(clause)) {
        found.push(canonical);
        break;
      }
    }
  }
  return found;
}

function cleanPhrase(phrase: string): string {
  return phrase
    .replace(/\s+/g, " ")
    .replace(/^[\s,.;:!?-]+|[\s,.;:!?-]+$/g, "")
    .trim();
}

function capitalise(phrase: string): string {
  const cleaned = cleanPhrase(phrase);
  return cleaned.length === 0
    ? cleaned
    : cleaned[0].toUpperCase() + cleaned.slice(1);
}

/** "built a Discord bot in TypeScript" -> "Built a Discord bot" */
function extractExperiences(clause: string): string[] {
  const experiences: string[] = [];
  const built =
    /\b(built|made|created|developed|launched|shipped|completed|finished|designed)\s+(.+)/i.exec(
      clause,
    );
  if (built) {
    const rest = built[2].split(/\s+(?:in|using|with|for)\s+/i)[0];
    const phrase = capitalise(`${built[1]} ${rest}`);
    if (phrase.split(" ").length >= 3 && phrase.length <= 80) {
      experiences.push(phrase);
    }
  }
  const joined = /\b(joined|won|interned at|worked on|volunteered at)\s+(.+)/i.exec(clause);
  if (joined) {
    const phrase = capitalise(`${joined[1]} ${joined[2]}`);
    if (phrase.split(" ").length >= 3 && phrase.length <= 80) {
      experiences.push(phrase);
    }
  }
  return experiences;
}

/** "now want a remote backend internship" -> "Remote backend internship" */
function extractGoals(clause: string): string[] {
  const goals: string[] = [];
  const patterns = [
    /\b(?:want|wants|aiming|hoping|planning|plan|looking|seeking|goal is|dream is)\s+(?:to\s+|for\s+|a\s+|an\s+|the\s+)?(.+)/i,
    /\binterested in\s+(?:a\s+|an\s+)?(.+?\b(?:internship|job|role|career|position)\b.*)/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(clause);
    if (match) {
      let phrase = cleanPhrase(match[1]);
      phrase = phrase.replace(/^(?:to|for|a|an|the)\s+/i, "");
      phrase = capitalise(phrase);
      if (phrase.length >= 3 && phrase.length <= 80) goals.push(phrase);
    }
  }
  return goals;
}

/** "interested in robotics" / "I love chess" -> interest, if not a job goal. */
function extractStatedInterests(clause: string): string[] {
  const match =
    /\b(?:interested in|i (?:like|love|enjoy)|passionate about)\s+(.+)/i.exec(clause);
  if (!match) return [];
  const phrase = cleanPhrase(match[1]).replace(/^(?:a|an|the)\s+/i, "");
  if (/\b(internship|job|role|career|position)\b/i.test(phrase)) return [];
  if (phrase.split(" ").length > 4 || phrase.length > 40) return [];
  return [capitalise(phrase)];
}

/** "learning Rust" / "skilled in Python" -> skill, even if not in the dictionary. */
function extractStatedSkills(clause: string): string[] {
  const match =
    /\b(?:learning|learned|skilled in|experience with|proficient in)\s+(.+)/i.exec(clause);
  if (!match) return [];
  const phrase = cleanPhrase(match[1]).replace(/^(?:a|an|the)\s+/i, "");
  if (phrase.split(" ").length > 3 || phrase.length > 40) return [];
  return [capitalise(phrase)];
}

/**
 * A deliberately small, transparent extractor. It works clause by
 * clause so that "I dropped biology club, built a Discord bot in
 * TypeScript, and now want a remote backend internship" removes
 * Biology instead of adding it, while still picking up the skill,
 * the experience and the goal from the other clauses.
 *
 * Swapping in a real AI API later means writing one new class that
 * implements NoteExtractor; validation and storage do not change.
 */
export class RuleBasedExtractor implements NoteExtractor {
  extract(note: string): Extraction {
    const result: Extraction = {
      skills: [],
      interests: [],
      experiences: [],
      goals: [],
      removedSkills: [],
      removedInterests: [],
      removedExperiences: [],
      removedGoals: [],
    };

    const clauses = note
      .split(/[,;\n]|(?<=[.!?])\s+|\band\b|\bbut\b/i)
      .map((clause) => clause.trim())
      .filter((clause) => clause.length > 0);

    for (const clause of clauses) {
      const isRemoval = REMOVAL_PATTERN.test(clause);
      const goals = extractGoals(clause);
      // A goal clause ("I want a data science internship", "I want to
      // learn Python") describes the future, not a current skill or
      // interest, so dictionary matches inside it are not added as
      // skills/interests. A test caught this: "data science" was
      // landing in interests as well as in the goal.
      const isGoalClause = goals.length > 0;
      // ...unless it is a removal ("I no longer want to do biology"),
      // where the dictionary match is exactly what should be removed.
      const skills =
        isGoalClause && !isRemoval
          ? []
          : dedupe([
              ...matchesDictionary(clause, SKILLS),
              ...(isRemoval ? [] : extractStatedSkills(clause)),
            ]);
      const interests =
        isGoalClause && !isRemoval
          ? []
          : dedupe([
              ...matchesDictionary(clause, INTERESTS),
              ...(isRemoval ? [] : extractStatedInterests(clause)),
            ]);

      if (isRemoval) {
        result.removedSkills.push(...skills);
        result.removedInterests.push(...interests);
        result.removedGoals.push(...goals);
      } else {
        result.skills.push(...skills);
        result.interests.push(...interests);
        result.goals.push(...goals);
        result.experiences.push(...extractExperiences(clause));
      }
    }

    // A removal in the same note wins over an addition of the same item.
    const withoutRemoved = (added: string[], removed: string[]) =>
      added.filter(
        (item) => !removed.some((r) => r.toLowerCase() === item.toLowerCase()),
      );

    return {
      skills: dedupe(withoutRemoved(result.skills, result.removedSkills)),
      interests: dedupe(withoutRemoved(result.interests, result.removedInterests)),
      experiences: dedupe(result.experiences),
      goals: dedupe(withoutRemoved(result.goals, result.removedGoals)),
      removedSkills: dedupe(result.removedSkills),
      removedInterests: dedupe(result.removedInterests),
      removedExperiences: dedupe(result.removedExperiences),
      removedGoals: dedupe(result.removedGoals),
    };
  }
}
