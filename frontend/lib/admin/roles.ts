/**
 * The seeded roles, as ids (spec 027 FR-002; SCHEMA.md §16).
 *
 * Resolved by ID rather than by name, for the reason migration 000019 gives
 * when it inserts them `OVERRIDING SYSTEM VALUE`: their ids are a schema
 * contract, and renaming a role is a display change that must not alter
 * behaviour.
 */
export const ROLE_TENANT = 1;
export const ROLE_GAME_MASTER = 2;
export const ROLE_ADMIN = 3;
export const ROLE_GATE_KEEPER = 4;
export const ROLE_SUPER_ADMIN = 5;

/**
 * The CANONICAL role names, which is what every surface renders (FR-191).
 *
 * The design's badge and card read "Booth Op."; that denotes GAME MASTER and is
 * not a fifth name for it. FR-039 already makes surface naming normative — one
 * concept, one word, in badges, cards, the role picker, the edit dialog's role
 * select and the acceptance assertions alike.
 */
export const ROLE_LABELS: Record<number, string> = {
  [ROLE_TENANT]: "Tenant",
  [ROLE_GAME_MASTER]: "Game Master",
  [ROLE_ADMIN]: "Admin",
  [ROLE_GATE_KEEPER]: "Gate Keeper",
  [ROLE_SUPER_ADMIN]: "Super Admin",
};

/**
 * What the create wizard's role picker offers (FR-190).
 *
 * Four roles, and never Super Admin: no console surface creates one. ADMIN is
 * offered only to a Super Admin, which is FR-042 and FR-047 rendered rather than
 * a new rule invented for this screen.
 *
 * GATE KEEPER is present because FR-182 makes this the only place an account is
 * made, so omitting it here would leave FR-049's role with no creation route at
 * all — the design draws no Gate Keeper badge, and that is the drawing being
 * incomplete rather than the role set being three.
 */
export function creatableRoles(superAdmin: boolean): number[] {
  const roles = [ROLE_TENANT, ROLE_GAME_MASTER, ROLE_GATE_KEEPER];
  return superAdmin ? [...roles, ROLE_ADMIN] : roles;
}

/**
 * Whether a role is held on a Tenant or a Booth, rather than on the event.
 *
 * Gate Keeper and Admin bind to the EVENT (FR-005), so the wizard and the edit
 * dialog must ask them for nothing — a booth picker shown to a Gate Keeper has
 * no correct answer.
 */
export function needsAssignment(roleID: number | null): boolean {
  return roleID === ROLE_TENANT || roleID === ROLE_GAME_MASTER;
}
