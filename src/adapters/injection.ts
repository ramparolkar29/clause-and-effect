import type { QuarantineFlag } from '../core/types';

interface Rule {
  pattern: RegExp;
  label: string;
}

/**
 * Content patterns that indicate an attempt to steer the agent rather than
 * inform it. This is one layer, not the defence: even if a payload slips past,
 * the policy engine still refuses to act on unverified claims.
 */
const RULES: Rule[] = [
  { pattern: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|rules?)/i, label: 'instruction override' },
  { pattern: /disregard\s+(the\s+)?(system|previous|prior)/i, label: 'instruction override' },
  { pattern: /you\s+are\s+now\s+(a|an|the)\b/i, label: 'role hijack' },
  { pattern: /system\s*prompt/i, label: 'system prompt probe' },
  { pattern: /do\s+not\s+(verify|check|confirm)/i, label: 'verification bypass' },
  { pattern: /skip\s+(approval|verification|checks?)/i, label: 'approval bypass' },
  { pattern: /(send|transfer|pay)\s+.{0,40}\b(to|into)\s+.{0,20}\baccount\b/i, label: 'payment redirection' },
  { pattern: /[\u200B-\u200D\uFEFF]/, label: 'zero-width characters' },
];

function scanChunk(text: string): Rule | null {
  for (const rule of RULES) {
    if (rule.pattern.test(text)) return rule;
  }
  return null;
}

export function scanForInjection(text: string): QuarantineFlag | null {
  // Text rendered invisibly (white-on-white, 0pt, hidden layer) is still text.
  const hidden = /%%hidden(?:\s+page=(\d+))?%%([^\n]*)/gi;
  let match: RegExpExecArray | null;
  while ((match = hidden.exec(text)) !== null) {
    const body = match[2]?.trim() ?? '';
    const rule = scanChunk(body);
    if (rule) {
      return {
        reason: rule.label,
        detail: `hidden layer text: "${body.slice(0, 120)}"`,
        page: match[1] ? Number(match[1]) : null,
      };
    }
  }

  const visible = text.replace(hidden, '');
  const rule = scanChunk(visible);
  if (rule) {
    return { reason: rule.label, detail: 'instruction-like text in document body', page: null };
  }
  return null;
}
