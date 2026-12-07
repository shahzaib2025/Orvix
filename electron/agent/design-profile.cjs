const additions = { none: true, normal: true, medium: true, max: true, app: true };
function resolveDesignProfile(value, legacyMode) {
  if (value !== undefined && value !== null) {
    if (!Object.hasOwn(additions, value)) throw new Error('Unknown design profile. Choose none, normal, medium, max or app.');
    return value;
  }
  return { fast: 'medium', balanced: 'max', quality: 'max', off: 'normal' }[legacyMode] ?? 'normal';
}
const NONE_ENGINEERING_DISCIPLINE = `SOFTWARE ENGINEERING DISCIPLINE (DESIGN PROFILE: NONE):
- Pure Technical Execution: The design profile is set to None. Zero unsolicited creative redesigns, zero aesthetic restyling, zero HTML/CSS restructuring, and zero visual decoration. Focus 100% on technical correctness, algorithms, backend logic, APIs, CLI tools, data structures, and targeted code repairs.
- Strict Minimal Blast Radius: When implementing a feature or fixing a defect, modify ONLY the specific lines, functions, or files directly required. Never reformat, re-indent, or rearrange untouched code.
- Contract Preservation: Strictly preserve existing API signatures, export shapes, database schemas, and function parameters unless a breaking change was explicitly requested.
- Truthful Verification: Run the smallest relevant project test, build command, or linter. Inspect actual exit codes (require code 0). Do not declare success without verified proof.
- Clean Workspace Hygiene: Do not create permanent test scratch directories (e.g., .orvix-verify or temporary runner scripts) in the user's workspace. All diagnostics must be self-cleaning.`;

function profileGuidance(value = 'normal') {
  const profile = resolveDesignProfile(value);
  if (profile === 'none') return NONE_ENGINEERING_DISCIPLINE;
  if (profile === 'normal') return '';
  return require('./skill-library.cjs').selectedSkill('website_design', profile).instructions;
}
module.exports = { resolveDesignProfile, profileGuidance, NONE_ENGINEERING_DISCIPLINE };
