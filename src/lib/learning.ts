/**
 * Arabic learning center content and browser-local progress.
 *
 * Lessons are descriptive education only: no personal recommendations, no
 * profit promises, and no market data. Progress (which lesson quizzes were
 * answered, and whether correctly) lives only in this browser and is
 * strictly re-validated on load because local storage is user-editable.
 */

export interface LessonQuiz {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface Lesson {
  id: string;
  title: string;
  minutes: number;
  summary: string;
  points: string[];
  quiz: LessonQuiz;
}

export const LESSONS: Lesson[] = [
  {
    id: 'basics',
    title: 'ما هو التداول؟',
    minutes: 3,
    summary: 'شراء أصل بسعر وبيعه لاحقًا بسعر مختلف، والفرق بعد الرسوم هو النتيجة.',
    points: [
      'الأسواق المعروفة: الأسهم والعملات الرقمية والفوركس والسلع، ولكل سوق ساعات ورسوم ومخاطر مختلفة.',
      'السعر يتحرك بالعرض والطلب، وبين سعر الشراء وسعر البيع فرق يسمى السبريد وهو تكلفة ضمنية.',
      'أمر السوق ينفذ فورًا بأفضل سعر متاح، والأمر المحدد ينفذ فقط عند سعرك أو أفضل منه وقد لا ينفذ أبدًا.',
      'وقف الخسارة يغلق الصفقة عند حد خسارة مخطط، وجني الربح يغلقها عند هدف مخطط.',
      'الرافعة المالية تضخّم الربح والخسارة معًا وقد تصفّي الحساب؛ ليست أداة للمبتدئ.',
    ],
    quiz: {
      question: 'اشتريت بسعر 100 وبعت بسعر 104، والرسوم الكلية 1. ما صافي النتيجة لكل وحدة؟',
      options: ['ربح 4', 'ربح 3', 'خسارة 1'],
      correctIndex: 1,
      explanation: 'الفرق 4 ناقص الرسوم 1 يساوي ربحًا صافيًا 3 لكل وحدة.',
    },
  },
  {
    id: 'candles',
    title: 'قراءة الشموع اليابانية',
    minutes: 4,
    summary: 'كل شمعة تلخص الافتتاح والأعلى والأدنى والإغلاق لفترة واحدة.',
    points: [
      'إذا كان الإغلاق أعلى من الافتتاح فالشمعة صاعدة، وإذا كان أدنى فهي هابطة.',
      'الجسم بين الافتتاح والإغلاق، والذيول تصل إلى الأعلى والأدنى وتُظهر رفض السعر لتلك المناطق.',
      'ذيل سفلي طويل يعني أن السعر هبط ثم عاد قبل الإغلاق، لكنه وحده لا يضمن الصعود.',
      'الاتجاه يُقرأ من مجموعة شموع: قمم وقيعان أعلى تعني ميلًا صاعدًا، والعكس هابط، وبين مستويين جانبي.',
      'الدعم والمقاومة منطقتان تقريبيتان توقف عندهما السعر سابقًا، وقد يُكسر أيٌّ منهما.',
    ],
    quiz: {
      question: 'شمعة افتتاحها 100 وإغلاقها 92 وأعلاها 103 وأدناها 90. ما نوعها؟',
      options: ['صاعدة', 'هابطة', 'لا يمكن المعرفة'],
      correctIndex: 1,
      explanation: 'الإغلاق 92 أدنى من الافتتاح 100، فالشمعة هابطة مهما كان الذيل.',
    },
  },
  {
    id: 'trend-ma',
    title: 'الاتجاه والمتوسط المتحرك',
    minutes: 4,
    summary: 'المتوسط المتحرك ينعّم الحركة ليُظهر الاتجاه العام دون ضوضاء كل شمعة.',
    points: [
      'SMA هو متوسط أسعار الإغلاق لعدد فترات؛ مثال SMA 5 لإغلاقات 100 و102 و104 و103 و106 يساوي 103.',
      'متوسط يرتفع وسعر فوقه يعني ميلًا صاعدًا، ومتوسط ينخفض وسعر تحته يعني ميلًا هابطًا.',
      'تقاطع متوسط سريع (5) فوق بطيء (20) إشارة اتجاه متأخرة، لأنها مبنية على أسعار حدثت فعلًا.',
      'في السوق الجانبي تتكرر التقاطعات الخاطئة وتأكل الرسوم أي مكسب صغير.',
      'EMA يعطي وزنًا أكبر للأسعار الحديثة فيتفاعل أسرع، لكنه أكثر حساسية للضوضاء.',
      'احسب الإشارات على الشموع المغلقة فقط، فالشمعة المتشكلة تتغير حتى إغلاقها.',
    ],
    quiz: {
      question: 'SMA 20 يرتفع تدريجيًا والسعر الحالي فوقه. ما القراءة الوصفية؟',
      options: ['الاتجاه يميل إلى الصعود', 'الاتجاه يميل إلى الهبوط', 'السعر سيصعد حتمًا'],
      correctIndex: 0,
      explanation: 'ميل صاعد وصفيًا، دون أي ضمان لاستمرار الصعود.',
    },
  },
  {
    id: 'risk-sizing',
    title: 'إدارة المخاطر وحجم الصفقة',
    minutes: 5,
    summary: 'حدّد خسارتك المخططة أولًا، ثم اشتق كمية الصفقة من مسافة وقف الخسارة.',
    points: [
      'قاعدة تعليمية شائعة: المخاطرة بنحو 1% من الحساب التجريبي في الصفقة الواحدة.',
      'الكمية = مبلغ المخاطرة ÷ |سعر الدخول − وقف الخسارة|.',
      'مثال: حساب 1000 ومخاطرة 1% تساوي 10؛ دخول 100 ووقف 95 يعني كمية وحدتين وقيمة صفقة 200.',
      'إذا كان الهدف 110 فالربح المحتمل 20، أي عائد مقابل مخاطرة 2 إلى 1 قبل الرسوم والانزلاق.',
      'لا تُبعد وقف الخسارة لأن السعر اقترب منه، ولا تخاطر بكل الحساب في صفقة واحدة.',
      'سلسلة خسائر صغيرة يمكن التعافي منها، أما خسارة ضخمة واحدة فقد تنهي الحساب.',
    ],
    quiz: {
      question: 'حسابك التجريبي 500 دولار وتريد المخاطرة بنسبة 1% في الصفقة. كم تخاطر؟',
      options: ['50 دولارًا', '5 دولارات', '500 دولار'],
      correctIndex: 1,
      explanation: '1% من 500 تساوي 5 دولارات هي أقصى خسارة مخططة للصفقة.',
    },
  },
  {
    id: 'rsi',
    title: 'مؤشر RSI',
    minutes: 4,
    summary: 'يقيس RSI سرعة الحركة وقوتها بين 0 و100، غالبًا على 14 فترة.',
    points: [
      'فوق 70 منطقة تشبّع شرائي: صعد السعر بسرعة وربما يحتاج تهدئة.',
      'تحت 30 منطقة تشبّع بيعي: هبط السعر بسرعة وربما يقترب ارتداد.',
      'في اتجاه صاعد قوي قد يبقى RSI فوق 70 طويلًا بينما يستمر الصعود، والعكس في الهبوط.',
      'قراءة أقوى تجمع السياق: اتجاه عام، وقرب من دعم، وعودة RSI فوق 30 بعد هبوطه تحتها.',
      'لا تستخدم أي مؤشر وحده؛ المؤشرات وصف للماضي القريب وليست تنبؤًا.',
    ],
    quiz: {
      question: 'RSI عند 82 والاتجاه العام صاعد بقوة. هل يضمن ذلك هبوط السعر الآن؟',
      options: ['نعم، يضمن الهبوط', 'لا يضمن الهبوط'],
      correctIndex: 1,
      explanation: 'قد يبقى RSI مرتفعًا طوال اتجاه صاعد قوي؛ لا ضمان في أي مؤشر.',
    },
  },
  {
    id: 'backtest-paper',
    title: 'الاختبار التاريخي والتداول الورقي',
    minutes: 5,
    summary: 'اختبر الفكرة على شموع مغلقة ثم درّبها ورقيًا قبل أي مال حقيقي.',
    points: [
      'Backtest الجيد يحتسب الرسوم والانزلاق ووقف الخسارة وجني الربح، ويقارن بالشراء والاحتفاظ.',
      'إفراط الملاءمة: ضبط المعاملات على الماضي حتى تبدو مثالية، ثم تفشل على بيانات جديدة.',
      'Walk-Forward يختار المعاملات من بيانات سابقة فقط ويختبرها على فترة لاحقة لم تُرَ.',
      'Paper Trading يدرّب التنفيذ والانضباط بلا مال حقيقي، لكنه لا يحاكي الخوف والطمع تمامًا.',
      'سجّل كل صفقة وسببها في اليوميات؛ مراجعة الأخطاء أسرع طريق للتحسن.',
      'انتقل إلى Testnet ثم مبالغ صغيرة فقط بعد نتائج مستقرة، وبمفتاح بلا صلاحية سحب.',
    ],
    quiz: {
      question: 'استراتيجية ربحت في Backtest بعد ضبط معاملاتها على الفترة نفسها مرات كثيرة. ما الخطر الأكبر؟',
      options: ['إفراط الملاءمة للماضي', 'الرسوم صفر دائمًا', 'لا خطر إطلاقًا'],
      correctIndex: 0,
      explanation: 'الضبط المتكرر على الفترة نفسها يلائم الضوضاء؛ التحقق خارج العينة يكشف ذلك.',
    },
  },
];

export const LEARNING_PROGRESS_KEY = 'tte-learning-progress-v1';

export interface LessonProgress {
  completedAt: number;
  correct: boolean;
}

export type LearningProgress = Record<string, LessonProgress>;

const LESSON_IDS = new Set(LESSONS.map((lesson) => lesson.id));

export function parseLearningProgress(raw: string | null): LearningProgress {
  if (!raw || raw.length > 20_000) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const progress: LearningProgress = {};
  for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!LESSON_IDS.has(id)) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const entry = value as Record<string, unknown>;
    if (
      typeof entry.completedAt !== 'number' ||
      !Number.isInteger(entry.completedAt) ||
      entry.completedAt <= 0 ||
      typeof entry.correct !== 'boolean'
    ) {
      continue;
    }
    progress[id] = { completedAt: entry.completedAt, correct: entry.correct };
  }
  return progress;
}

export function loadLearningProgress(
  storage: Pick<Storage, 'getItem'> | null,
): LearningProgress {
  try {
    return parseLearningProgress(storage?.getItem(LEARNING_PROGRESS_KEY) ?? null);
  } catch {
    return {};
  }
}

export function saveLearningProgress(
  storage: Pick<Storage, 'setItem'> | null,
  progress: LearningProgress,
): boolean {
  try {
    const clean = parseLearningProgress(JSON.stringify(progress));
    storage?.setItem(LEARNING_PROGRESS_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export interface LearningSummary {
  total: number;
  completed: number;
  correct: number;
  percent: number;
}

export function summarizeLearning(progress: LearningProgress): LearningSummary {
  const total = LESSONS.length;
  let completed = 0;
  let correct = 0;
  for (const lesson of LESSONS) {
    const entry = progress[lesson.id];
    if (!entry) continue;
    completed += 1;
    if (entry.correct) correct += 1;
  }
  return {
    total,
    completed,
    correct,
    percent: total === 0 ? 0 : Math.round((completed / total) * 100),
  };
}
