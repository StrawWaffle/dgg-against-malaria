// Who can do what. The table in docs/PLAN.md, as code.

export type Role = "super" | "admin" | "moderator";

export const ROLE_NAMES: Record<Role, string> = {
  super: "Super admin",
  admin: "Admin conductor",
  moderator: "Moderator conductor",
};

export type Permission =
  /** Draw, mark a draw played or void it, set YEE/PEPE on a donation. */
  | "conduct"
  /** Create campaigns, change their dates and state. */
  | "manageCampaigns"
  /** Exclude an entry, put it back, change its weight, with a reason. */
  | "fixEntries"
  /** Add and remove moderator conductors. */
  | "manageModerators"
  /** Add and remove admin conductors. */
  | "manageAdmins"
  /** Run an AMF read or the export now. */
  | "runJobs"
  /** See the whole audit log, including who was made a conductor. */
  | "readFullAudit";

const GRANTS: Record<Role, Permission[]> = {
  moderator: ["conduct"],
  admin: ["conduct", "manageCampaigns", "fixEntries", "manageModerators", "runJobs", "readFullAudit"],
  super: ["conduct", "manageCampaigns", "fixEntries", "manageModerators", "manageAdmins", "runJobs", "readFullAudit"],
};

export const permissionsOf = (role: Role | null): Permission[] => (role ? GRANTS[role] : []);

export const can = (role: Role | null, permission: Permission) => permissionsOf(role).includes(permission);

/** Which conductor roles this role may give or take away. */
export function canManage(role: Role | null, target: "admin" | "moderator"): boolean {
  return can(role, target === "admin" ? "manageAdmins" : "manageModerators");
}
