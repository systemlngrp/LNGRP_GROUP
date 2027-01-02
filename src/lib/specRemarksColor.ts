// Owner, 02-Jan-2027: Special Remarks cell is sky blue when a remark is filled, white when blank.
export const REMARK_FILLED_BG = "#87ceeb";
export const REMARK_BLANK_BG = "#ffffff";
export function specialRemarksBg(text: unknown) {
  return String(text ?? "").trim() ? REMARK_FILLED_BG : REMARK_BLANK_BG;
}
