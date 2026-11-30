// Stage values are stored as-is ("فاز", "خسر"); only the label shown to people changes.
const DISPLAY_AR: Record<string, string> = { "فاز": "تم البيع", "خسر": "غير مهتم" };
const DISPLAY_EN: Record<string, string> = { "فاز": "Sold", "خسر": "Not interested" };

// A clinic reads the same stages in its own words (set once the clinic settings load, see hooks/use-clinic.ts).
const CLINIC_AR: Record<string, string> = { "مؤهل": "بانتظار تحديد موعد", "تم الحجز": "حجز موعدًا", "فاز": "تمت الزيارة" };
const CLINIC_EN: Record<string, string> = { "مؤهل": "Waiting for a time", "تم الحجز": "Appointment booked", "فاز": "Visited" };
let clinicWording = false;

export function setClinicStageWording(on: boolean) {
  clinicWording = on;
}

export function stageDisplayLabel(stage: string, lang: "ar" | "en") {
  if (clinicWording) {
    const own = (lang === "en" ? CLINIC_EN : CLINIC_AR)[stage];
    if (own) return own;
  }
  return (lang === "en" ? DISPLAY_EN : DISPLAY_AR)[stage] ?? stage;
}
