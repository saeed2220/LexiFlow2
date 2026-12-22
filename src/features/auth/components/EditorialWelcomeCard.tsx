import {useState} from 'react';
import emptyDeckNotebookImg from '../../../assets/images/empty_deck_notebook_tea_1796324982909.jpg';
import {LtrText, MaterialIcon} from '../../../shared';

export function EditorialWelcomeCard() {
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <>
      {/* Mobile Editorial Welcome Card (< md) */}
      <section className="md:hidden bg-ivory border border-warm-border rounded-2xl p-4 shadow-paper-card flex items-center gap-3.5">
        <div className="w-20 h-20 rounded-xl overflow-hidden bg-beige border border-warm-border shrink-0 flex items-center justify-center">
          {imageFailed ? (
            <MaterialIcon
              name="auto_stories"
              className="text-[32px] text-medium-brown"
            />
          ) : (
            <img
              src={emptyDeckNotebookImg}
              alt="دفترچه یادداشت کاغذ گرم و قلم برنجی در فضای آرام مطالعه"
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(true)}
              className="w-full h-full object-cover"
            />
          )}
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <div className="inline-flex items-center gap-1 self-start px-2.5 py-0.5 rounded-full bg-beige text-primary-brown text-[11px] font-semibold">
            <MaterialIcon
              name="auto_stories"
              className="text-[14px] text-caramel"
            />
            <span>همراه هوشمند یادگیری واژگان</span>
          </div>
          <h1 className="text-lg font-bold text-deep-brown leading-snug">
            خوش آمدید
          </h1>
          <p className="text-xs leading-relaxed text-ink-variant">
            مسیر یادگیری زبان انگلیسی را با{' '}
            <LtrText className="font-semibold text-primary-brown">
              LexiFlow2
            </LtrText>{' '}
            با آرامش و تمرکز ادامه دهید.
          </p>
        </div>
      </section>

      {/* Desktop Centered Welcome Header (>= md) */}
      <section className="hidden md:flex flex-col gap-2 text-center">
        <div className="inline-flex items-center justify-center gap-1.5 self-center px-3.5 py-1 rounded-full bg-beige text-ink-variant">
          <MaterialIcon
            name="auto_stories"
            className="text-[16px] text-caramel-ink"
          />
          <span className="text-[11px] font-semibold">
            همراه هوشمند یادگیری واژگان
          </span>
        </div>
        <h1 className="text-2xl font-bold text-ink-primary mt-1">خوش آمدید</h1>
        <p className="text-sm text-ink-variant leading-relaxed">
          مسیر یادگیری زبان انگلیسی را با آرامش و تمرکز ادامه دهید
        </p>
      </section>
    </>
  );
}
