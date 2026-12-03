import {z} from 'zod';

export const signInSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'وارد کردن ایمیل الزامی است')
    .email('فرمت ایمیل معتبر نیست'),
  password: z
    .string()
    .min(8, 'رمز عبور باید حداقل ۸ کاراکتر باشد'),
});

export const signUpSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, 'نام نمایشی باید حداقل ۲ حرف باشد')
    .max(60, 'نام نمایشی نباید بیش از ۶۰ حرف باشد'),
  email: z
    .string()
    .trim()
    .min(1, 'وارد کردن ایمیل الزامی است')
    .email('فرمت ایمیل معتبر نیست'),
  password: z
    .string()
    .min(8, 'رمز عبور باید حداقل ۸ کاراکتر باشد'),
});

export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'وارد کردن ایمیل الزامی است')
    .email('فرمت ایمیل معتبر نیست'),
});

export type SignInInput = z.infer<typeof signInSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
