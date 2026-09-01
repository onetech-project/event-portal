import { z } from "zod";

/**
 * The admin console's sign-in credential.
 *
 * One definition, shared by the login server action and the form that submits
 * to it (frontend-architecture-refactor FR-022). The server remains the authority: the API refuses
 * bad credentials regardless of what passes here, and this schema only decides
 * whether the request is worth making.
 */
export const loginSchema = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});

export type LoginForm = z.infer<typeof loginSchema>;
