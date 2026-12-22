import type {FormEvent} from 'react';
import type {VocabularyEntryDto} from '../../../application';
import {
  CEFR_LEVELS,
  VOCABULARY_CATEGORIES,
  type CefrLevel,
  type VocabularyCategory,
} from '../../../domain';
import {
  Button,
  Card,
  Input,
  LtrText,
  MaterialIcon,
  StateNotice,
} from '../../../shared';
import {
  CATEGORY_LABELS_FA,
  PART_OF_SPEECH_SUGGESTIONS,
  type VocabularyFormErrors,
  type VocabularyFormValues,
} from '../../learning/learningViewHelpers';

export interface VocabularyFormPanelProps {
  readonly editingEntry: VocabularyEntryDto | null;
  readonly formValues: VocabularyFormValues;
  readonly formErrors: VocabularyFormErrors;
  readonly senseHintText: string | null;
  readonly isSubmitting: boolean;
  readonly onChangeValues: (
    updater: (prev: VocabularyFormValues) => VocabularyFormValues,
  ) => void;
  readonly onWrittenFormBlur: () => void;
  readonly onClose: () => void;
  readonly onSubmit: (event: FormEvent) => void;
}

export function VocabularyFormPanel({
  editingEntry,
  formValues,
  formErrors,
  senseHintText,
  isSubmitting,
  onChangeValues,
  onWrittenFormBlur,
  onClose,
  onSubmit,
}: VocabularyFormPanelProps) {
  const isEditing = editingEntry !== null;

  return (
    <Card tone="ivory" className="p-5">
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-warm-border">
          <h2 className="text-base font-bold text-deep-brown">
            {isEditing ? 'ویرایش اطلاعات واژه' : 'ثبت واژه یا معنای جدید'}
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            disabled={isSubmitting}
          >
            <MaterialIcon name="close" className="text-[18px]" />
            <span>بستن</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Input
            id="vocab-written-form"
            label="عبارت انگلیسی *"
            ltr
            placeholder="e.g. eloquent"
            value={formValues.writtenForm}
            readOnly={isEditing}
            disabled={isSubmitting}
            error={formErrors.writtenForm}
            onBlur={onWrittenFormBlur}
            onChange={(event) =>
              onChangeValues((prev) => ({
                ...prev,
                writtenForm: event.target.value,
              }))
            }
          />

          <Input
            id="vocab-sense-index"
            label="شماره معنا (Sense Index) *"
            type="number"
            min={1}
            step={1}
            ltr
            value={formValues.senseIndexText}
            disabled={isSubmitting}
            error={formErrors.senseIndexText}
            onChange={(event) =>
              onChangeValues((prev) => ({
                ...prev,
                senseIndexText: event.target.value,
              }))
            }
          />

          {!isEditing ? (
            <div className="flex flex-col gap-1">
              <Input
                id="vocab-ipa"
                label="آوانگاری IPA (اختیاری)"
                ltr
                placeholder="/ˈɛləkwənt/"
                value={formValues.ipa}
                disabled={isSubmitting}
                onChange={(event) =>
                  onChangeValues((prev) => ({
                    ...prev,
                    ipa: event.target.value,
                  }))
                }
              />
              <p className="text-[11px] text-ink-secondary">
                فقط در صورت ایجاد فرم نوشتاری پایه جدید (LexicalForm) ذخیره
                می‌شود.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-ink-variant">
                آوانگاری IPA (فقط خواندنی)
              </span>
              <div
                data-testid="vocab-ipa-readonly"
                className="min-h-[48px] rounded-xl bg-surface-low border border-warm-border px-3.5 flex items-center justify-between text-sm text-deep-brown"
              >
                {editingEntry.lexicalForm.ipa ? (
                  <LtrText mono>{editingEntry.lexicalForm.ipa}</LtrText>
                ) : (
                  <span className="text-xs text-ink-secondary">ثبت نشده</span>
                )}
              </div>
              <p className="text-[11px] text-ink-secondary">
                آوانگاری متعلق به فرم نوشتاری مشترک (LexicalForm) است و در
                ویرایش معنای واژه تغییر داده نمی‌شود.
              </p>
            </div>
          )}
        </div>

        {isEditing && (
          <p className="text-[11px] text-ink-secondary">
            فرم نوشتاری پایه پس از ثبت ثابت می‌ماند تا معناهای مختلف یک واژه
            به‌درستی از هم تفکیک شوند.
          </p>
        )}

        {senseHintText && <StateNotice tone="info" message={senseHintText} />}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="flex flex-col gap-1.5">
            <Input
              id="vocab-pos"
              label="نقش دستوری *"
              ltr
              list="pos-suggestions"
              placeholder="verb, noun, adjective..."
              value={formValues.partOfSpeech}
              disabled={isSubmitting}
              error={formErrors.partOfSpeech}
              onChange={(event) =>
                onChangeValues((prev) => ({
                  ...prev,
                  partOfSpeech: event.target.value,
                }))
              }
            />
            <datalist id="pos-suggestions">
              {PART_OF_SPEECH_SUGGESTIONS.map((pos) => (
                <option key={pos} value={pos} />
              ))}
            </datalist>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="vocab-category"
              className="text-xs font-semibold text-ink-variant"
            >
              نوع عبارت *
            </label>
            <select
              id="vocab-category"
              value={formValues.category}
              disabled={isSubmitting}
              onChange={(event) =>
                onChangeValues((prev) => ({
                  ...prev,
                  category: event.target.value as VocabularyCategory,
                }))
              }
              className="w-full min-h-[48px] rounded-xl bg-ivory border border-warm-border px-3.5 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
            >
              {VOCABULARY_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {CATEGORY_LABELS_FA[category]}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="vocab-cefr"
              className="text-xs font-semibold text-ink-variant"
            >
              سطح CEFR *
            </label>
            <select
              id="vocab-cefr"
              value={formValues.cefrLevel}
              disabled={isSubmitting}
              onChange={(event) =>
                onChangeValues((prev) => ({
                  ...prev,
                  cefrLevel: event.target.value as CefrLevel,
                }))
              }
              className="w-full min-h-[48px] rounded-xl bg-ivory border border-warm-border px-3.5 text-sm font-en text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
            >
              {CEFR_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </div>
        </div>

        <Input
          id="vocab-meaning"
          label="معنی فارسی *"
          placeholder="مثال: فصیح و شیوا"
          value={formValues.persianMeaning}
          disabled={isSubmitting}
          error={formErrors.persianMeaning}
          onChange={(event) =>
            onChangeValues((prev) => ({
              ...prev,
              persianMeaning: event.target.value,
            }))
          }
        />

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="vocab-note"
            className="text-xs font-semibold text-ink-variant"
          >
            یادداشت کاربردی فارسی (اختیاری)
          </label>
          <textarea
            id="vocab-note"
            rows={2}
            maxLength={500}
            disabled={isSubmitting}
            placeholder="نکته گرامری یا کاربردی در جمله..."
            value={formValues.usageNoteFa}
            onChange={(event) =>
              onChangeValues((prev) => ({
                ...prev,
                usageNoteFa: event.target.value,
              }))
            }
            className="w-full rounded-xl bg-ivory border border-warm-border p-3 text-sm text-ink-primary placeholder:text-ink-secondary/65 focus:outline-none focus:ring-2 focus:ring-caramel/35"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            <MaterialIcon name="save" className="text-[18px]" />
            <span>
              {isSubmitting
                ? 'در حال ذخیره...'
                : isEditing
                  ? 'ذخیره تغییرات'
                  : 'ذخیره واژه'}
            </span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={isSubmitting}
            onClick={onClose}
          >
            انصراف
          </Button>
        </div>
      </form>
    </Card>
  );
}
