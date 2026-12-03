import {describe, expect, it} from 'vitest';
import {
  forgotPasswordSchema,
  signInSchema,
  signUpSchema,
} from '../../src/application';

describe('Authentication DTO Zod Validation', () => {
  it('accepts valid sign-in payload and rejects invalid email or short password', () => {
    const valid = signInSchema.safeParse({
      email: 'learner@example.com',
      password: 'password123',
    });
    expect(valid.success).toBe(true);

    const invalid = signInSchema.safeParse({
      email: 'not-an-email',
      password: '123',
    });
    expect(invalid.success).toBe(false);
  });

  it('validates sign-up display name, email, and minimum password length', () => {
    const valid = signUpSchema.safeParse({
      displayName: 'سارا محمدی',
      email: 'sara@example.com',
      password: 'strong-password',
    });
    expect(valid.success).toBe(true);

    const shortName = signUpSchema.safeParse({
      displayName: 'س',
      email: 'sara@example.com',
      password: 'strong-password',
    });
    expect(shortName.success).toBe(false);
  });

  it('validates forgot-password recovery email', () => {
    expect(
      forgotPasswordSchema.safeParse({email: 'user@lexiflow.test'}).success,
    ).toBe(true);
    expect(forgotPasswordSchema.safeParse({email: ''}).success).toBe(false);
  });
});
