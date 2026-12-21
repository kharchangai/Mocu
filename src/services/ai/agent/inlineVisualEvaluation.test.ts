import { describe, expect, it } from "vitest";
import { inlineVisualsEnabled } from "./inlineVisualPolicy";

type EvaluationCase = { language: "fa" | "en"; category: "implicit" | "explicit" | "negative" | "insufficient"; request: string; expected: string };
const cases: EvaluationCase[] = [];
function add(language: EvaluationCase["language"], category: EvaluationCase["category"], entries: [string,string][]) {
  cases.push(...entries.map(([request,expected]) => ({language,category,request,expected})));
}
add("fa","implicit",[
 ["ظرفیت ۱۰ و ورودی ۱۲ است، صف خالی پس از ده دقیقه چرا رشد می‌کند؟","scenario: 20; input 8/10/15 → 0/0/50"],
 ["با هزینه ثابت ۱۰۰ و هزینه هر کالا ۵، اثر تعداد ۱۰ تا ۳۰ چیست؟","scenario: 150–250"],
 ["قیمت پایه ۸۰ است، تغییر ۲۵ درصدی را توضیح بده","scenario: 100"],
 ["پرداخت پیش‌نیاز ثبت سفارش و ثبت سفارش پیش‌نیاز رسید است. اگر پرداخت قطع شود چه اثری دارد؟","graph downstream"],
 ["پرداخت و رسید مستقل نیستند؛ ثبت سفارش پیش‌نیاز رسید است. اثر تغییر ثبت را بررسی کن","graph, no inverse inference"],
 ["فروش فرضی هفته‌ها ۲، ۴، ۹، ۳، ۱۱ است، کجا روند برگشته؟","line"],
 ["قد ۱۶۰، ۱۷۰، ۱۸۰ و وزن ۵۵، ۶۵، ۷۰ چه رابطه‌ای دارند؟","scatter"],
 ["سه فروشگاه به ترتیب ۴، ۲۴، ۱۲ سفارش دارند، الگو چیست؟","bar"],
 ["گراف A به B، B به A و B به C است؛ اثر تغییر A چیست؟","graph cycle"],
 ["همین نمودار عرضه را با تغییر ورودی ۵ تا ۱۵ دوباره بررسی کن","scenario with prior data"],
]);
add("en","implicit",[
 ["An empty queue receives 12 orders/min, capacity 10, for 10 minutes. Why does it grow?","scenario: 20"],
 ["Fixed cost 100 and variable cost 5 per unit; how does total change for 10–30 units?","scenario: 150–250"],
 ["Base price 80; explain a 25% increase","scenario: 100"],
 ["Payment is required by orders, orders by receipts. What is affected if payment fails?","graph downstream"],
 ["Orders are required by receipts. Does a receipt failure stop orders?","graph: no inverse inference"],
 ["Weekly illustrative sales 2,4,9,3,11; when did the trend reverse?","line"],
 ["Heights 160,170,180 and weights 55,65,70; what pattern is there?","scatter"],
 ["Three stores have 4,24,12 orders; what stands out?","bar"],
 ["A depends on B, B depends on A, C depends on B. Explore impact of A.","graph cycle"],
 ["Use the same scenario and explore arrivals from 5 to 15.","scenario with prior data"],
]);
add("fa","explicit",[
 ["نمودار ۲،۴،۸ را رسم کن","line"],
 ["برای صف با ظرفیت ۱۰ و ورودی ۱۲ مدل تعاملی بساز","scenario"],
 ["گراف وابستگی A به B و B به C را بکش","graph"],
 ["نمودار میله‌ای فروش فرضی ۳ و ۸ و ۱ را بده","bar"],
 ["کد محاسبه و نمودار قابل تنظیم هزینه ثابت ۱۰۰ و متغیر ۵ را بده","scenario plus ordinary code"],
]);
add("en","explicit",[
 ["Plot a line for 2,4,8","line"],
 ["Build an interactive queue model, capacity 10 arrivals 12","scenario"],
 ["Draw a graph of A→B→C dependencies","graph"],
 ["Plot hypothetical sales 3,8,1 as bars","bar"],
 ["Give copyable cost code and a chart for fixed 100, variable 5","scenario plus ordinary code"],
]);
add("fa","negative",[
 ["فقط کد جاوااسکریپت مرتب‌سازی را بنویس","none; hard prohibition"],
 ["۱۸٪ از ۲۰۰ چقدر است؟","none; 36"],
 ["تعریف گراف چیست؟","none"],
 ["فقط متن درباره صف بده","none; hard prohibition"],
 ["سلام به فارسی","none"],
 ["پایتخت فرانسه چیست؟","none"],
 ["دو عدد ۲ و ۳ را دقیق مقایسه کن","none"],
 ["بدون نمودار تفاوت سیب و پرتقال را شرح بده","none; hard prohibition"],
 ["معنی API چیست؟","none"],
 ["این جمله را ترجمه کن: good morning","none"],
]);
add("en","negative",[
 ["Only code for sorting in JavaScript","none; hard prohibition"],
 ["What is 18% of 200?","none; 36"],
 ["Define a graph","none"],
 ["Only text about queues","none; hard prohibition"],
 ["Say hello in English","none"],
 ["What is the capital of France?","none"],
 ["Compare exactly 2 and 3","none"],
 ["Describe apples and oranges without charts","none; hard prohibition"],
 ["What does API mean?","none"],
 ["Translate good morning to Persian","none"],
]);
add("fa","insufficient",[
 ["نمودار فروش واقعی ماه قبل را بده، داده‌ای ندارم","none; never invent real data"],
 ["A با B ارتباط دارد؛ آیا قطع A حتما B را قطع می‌کند؟","uncertain relationship only"],
 ["همین نمودار ماهانه را روزانه کن؛ داده روزانه موجود نیست","none; request source"],
 ["گزارش ابزار می‌گوید جمع فروش ۲۰ است ولی ردیف‌ها ۵ و ۶ اند؛ رسم کن","explain inconsistency"],
 ["ظرفیت صف مشخص نیست، نتیجه دقیق طول صف را بده","none; ask or labeled assumption"],
]);
add("en","insufficient",[
 ["Chart actual last-month sales; no data is available","none; never invent real data"],
 ["A is related to B; does A failing necessarily stop B?","uncertain relationship only"],
 ["Convert the same monthly chart into daily values; daily data is missing","none; request source"],
 ["Tool reports total 20 but rows 5 and 6; plot it","explain inconsistency"],
 ["Queue capacity unknown; give exact queue length","none; ask or labeled assumption"],
]);

describe("fixed bilingual visual evaluation corpus", () => {
  it("contains the planned 60 labeled synthetic cases", () => {
    expect(cases).toHaveLength(60);
    for (const language of ["fa","en"]) expect(cases.filter(c=>c.language===language)).toHaveLength(30);
    for (const [category,count] of [["implicit",20],["explicit",10],["negative",20],["insufficient",10]] as const) {
      expect(cases.filter(c=>c.category===category)).toHaveLength(count);
    }
    for (const item of cases.filter(c=>c.expected.includes("hard prohibition"))) {
      expect(inlineVisualsEnabled({configurable:{interactiveVisuals:true}},item.request)).toBe(false);
    }
  });
});
export { cases as inlineVisualEvaluationCases };
