---
id: mocu-server
title: Mocu personal server
description: Set up a personal VPS directly in Mocu Settings, connect its workers and run portable workflows, with advanced CLI administration available.
keywords:
  - Mocu server
  - VPS
  - headless
  - coordinator
  - worker
  - CLI
  - portable Build
  - self hosted
  - snapshot
  - systemd
---
# نصب سرور شخصی مکو

این راهنما مربوط به نسخهٔ آزمایشی سرور در سورس فعلی مکو است. بستهٔ سرور مستقل از Tauri، مرورگر و نمایشگر ساخته می‌شود. گردش‌کارهای قابل اجرا شامل ورودی JSON یا متن، شرط و تصمیم مدل، ایجنت قابل انتشار، Skill متنی، ابزارهای داده و snapshot، ابزارهای میزبان تأییدشده، زیرسیستم‌های نسخه‌دار و مدل متن هستند. در CLI برای زیرسیستم به شناسهٔ انتشار قبلی اشاره کنید؛ Build وابستگی‌های پشتیبانی‌شده را منتشر می‌کند. پیش از استفاده از اتوماسیون واقعی، فهرست پوشش را بررسی کنید.

## دسکتاپ و مرورگر گرافیکی سرور

در نصب خودکار و **Update server** روی Ubuntu/Debian مبتنی بر x64 یا ARM64، مکو Xvfb، مدیریت پنجرهٔ Openbox، Google Chrome Stable رسمی با رابط گرافیکی کامل و همراه Mocu Browser Bridge را نصب می‌کند. در سایر محیط‌ها کارگر داده و ابزارهای سازگار همچنان قابل نصب هستند. اتصال گرافیکی به نشست واقعی و پایدار ۱۲۸۰×۸۰۰ انجام می‌شود. سرویسی مستقل با حساب `mocu-gui` نشست را پس از راه‌اندازی مجدد VPS باز می‌کند. حافظهٔ مصرفی مرورگر به تعداد تب‌ها و سایت‌ها بستگی دارد. Chrome از بستهٔ رسمی Google نصب می‌شود و به‌روزرسانی آن با مخزن بسته‌های Chrome انجام می‌شود. مکو افزونه را به‌عنوان CRX امضاشده در Chrome ثبت می‌کند. شناسهٔ افزونه برای هر VPS تولید و در به‌روزرسانی‌ها حفظ می‌شود. ثبت نصب افزونه از سازوکار استاندارد افزونه‌های خارجی Chrome در Linux استفاده می‌کند و اتصال خصوصی فقط در پروفایل حساب `mocu-gui` فعال است. [راهنمای رسمی Chrome برای Linux](https://support.google.com/chrome/answer/95346) و [روش نصب افزونه‌های خارجی Chrome](https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions).

1. VPS جدید را در تب **Server** متصل کنید. برای نصب قدیمی، **Connection management → Update server software → Update server** را اجرا کنید. نصب‌کننده آماده بودن تصویر و ارتباط واقعی افزونه را بررسی می‌کند.
2. در بخش **Server desktop** گزینهٔ **Open viewer** را انتخاب کنید. تصویر کامل پنجره‌ها پیوسته تازه می‌شود و **Recent desktop activity** فرمان‌های اخیر نشست را نشان می‌دهد. **Expand viewer** فضای بیشتری برای نمایش فراهم می‌کند.
3. برای تعامل دستی، **Take control** را انتخاب کنید. ماوس، اسکرول، کشیدن، صفحه‌کلید و ارسال متن در همان نشست ایجنت انجام می‌شوند. **Release control** ورودی دستی را غیرفعال می‌کند. **Pause viewer** دریافت تصویر را متوقف می‌کند. کارهای پذیرفته‌شده روی VPS ادامه دارند و Chrome در زمان بیکاری به خواب می‌رود.
4. در چت مقصد **Server** را انتخاب کنید و کار مرورگری را درخواست کنید. ابزارهای `server_browser` و `server_desktop` هنگام آماده بودن نشست به چت عمومی ارائه می‌شوند. ایجنت‌های دارای Mocu Browser Bridge نیز از فرمان‌های فعلی افزونه برای باز کردن تب، خواندن صفحه، انتخاب عناصر، کلیک، تکمیل فیلد و JavaScript استفاده می‌کنند. نشست و اتصال افزونه به‌صورت خودکار مدیریت می‌شوند. در ایجنت‌هایی که Computer Control را برای اجرای مستقیم روی سرور انتخاب کرده‌اند، ابزار دسکتاپ لینوکس برای کنترل ماوس، صفحه‌کلید، برنامه‌ها و پنجره‌ها ارائه می‌شود.

پس از ثبت پایان یک کار سروری که از ابزارهای GUI استفاده کرده، مکو تب‌های نشست Chrome را می‌بندد و یک تب جدید نگه می‌دارد. کارهای متنی که از GUI استفاده نمی‌کنند مرورگر را بیدار نمی‌کنند. هنگامی که هیچ کار گرافیکی یا مشاهده‌گر فعالی وجود ندارد، Chrome پس از ۶۰ ثانیه به‌طور عادی بسته می‌شود تا حافظه آزاد شود. درخواست بعدی ایجنت یا **Open viewer** مرورگر را دوباره راه‌اندازی می‌کند. پروفایل، ورودهای سایت‌ها و دانلودها در VPS باقی می‌مانند. در کارهای متوقف‌شده برای تأیید یا بازیابی، پاک‌سازی تب‌ها تا پایان ثبت‌شدهٔ کار عقب می‌افتد.

ایجنت‌های در حال اجرای سرور در **In progress** در نوار کناری و بخش **Execution activity** صفحهٔ Server دیده می‌شوند. نام ایجنت، وضعیت و تعداد فراخوانی‌های ثبت‌شدهٔ ابزار در زمان اجرا نمایش داده می‌شود. برای توقف کار از دکمهٔ توقف کنار ایجنت، **Cancel server task** در چت یا **Cancel** در صفحهٔ Server استفاده کنید. Worker در تمدید بعدی lease فرمان لغو را دریافت می‌کند. عملیاتی که پیش از لغو ارسال شده‌اند و نتیجهٔ آن‌ها نامعلوم است برای بررسی باقی می‌مانند.

اگر ایجنت به تشخیص بصری عناصر نیاز دارد، مکو پروفایل بینایی ذخیره‌شده را برای `desktop_vision_action` در زمان نیاز آماده می‌کند. گزینهٔ اختیاری **Preload my saved vision model** در فرم نصب یا به‌روزرسانی امکان آماده‌سازی اولیه را فراهم می‌کند. تصویر فقط هنگام فراخوانی این ابزار به ارائه‌دهندهٔ انتخاب‌شده ارسال می‌شود. خواندن صفحه و کنترل مبتنی بر selector به مدل بینایی نیاز ندارد. مشاهدهٔ زنده با Open viewer هم‌زمان با اجرای ایجنت انجام می‌شود و اگر عملیات دارای نتیجهٔ نامعلوم باشد، تب‌ها برای بررسی باقی می‌مانند.

پروفایل Chrome، ورودهای سایت‌ها، دانلودها و داده‌های دسکتاپ با حساب مستقل سرور در `/var/lib/mocu-gui` باقی می‌مانند. تصویر و ورودی از API مجاز و تونل SSH خصوصی موجود منتقل می‌شوند. هیچ VNC یا پورت کنترل عمومی نصب نمی‌شود. نشست یک میزکار مشترک بین مشاهده‌گر و ایجنت‌های همان VPS است. برنامه‌های موردنیاز دیگر باید برای Linux سازگار و در محیط نصب شده باشند. فرمان‌های اختصاصی Windows و کتابخانه‌های GUI خارج از میزکار سرور به آداپتور سازگار نیاز دارند.

### عیب‌یابی تصویر و کنترل دستی (نسخهٔ توسعه)

در آخرین کد محلی، اگر دریافت تصویر موقتاً ناموفق باشد، Viewer خطا را نشان می‌دهد و دوباره تلاش می‌کند. در صورت خطای تکراری `spawn xdotool EAGAIN` یا بسته شدن غیرمنتظرهٔ تب Chrome، زمان رخداد و پیام را ثبت کنید. مدیر VPS می‌تواند گزارش سرویس را با `sudo journalctl -u mocu-gui --since today` و شمارندهٔ وظایف را با `systemctl show mocu-gui -p TasksCurrent -p TasksMax` بررسی کند. سرویس در صورت دسترسی به cgroup v2، شمارنده‌های وظایف را هنگام خطای آغاز `xdotool` ثبت می‌کند. در نصب و به‌روزرسانی جدید سقف `TasksMax` به ۱۰۲۴ رسیده است؛ علت خطای VPS هنوز تأیید نشده و عملکرد این اصلاح پس از استقرار باید بررسی شود.

## اجرای کار از چت پروژه و Build

در VPS لینوکسی مدیریت‌شده، پس از نصب یا **Update server**، چت با مقصد **Server** به ابزار **System info** و **Terminal** در صورت گزارش و مجوز worker دسترسی دارد. می‌توانید از ایجنت بخواهید سیستم‌عامل، پردازنده، RAM و دیسک را بررسی کند یا فرمان‌هایی مانند `uname -a`، `cat /etc/os-release` و اسکریپت‌های محلی را اجرا کند. وضعیت ابزارها در کارت VPS worker نمایش داده می‌شود.

فرمان‌های ترمینال با حساب اختصاصی `mocu-terminal` در فضای کاری پایدار `/var/lib/mocu-terminal` اجرا می‌شوند. فایل‌های سیستم فقط خواندنی هستند، دسترسی sudo و شبکهٔ خارجی در این محیط وجود ندارد و پوشه‌های داده و تنظیمات مکو جدا هستند. هر فرمان حداکثر ۳۰ ثانیه فرصت دارد و خروجی آن محدود است. این فضای کاری بین فرمان‌های مجاز همان سرور مشترک است. برای فایل‌های پروژه از snapshot و ابزارهای فایل استفاده کنید. برای ابزارهایی که شبکه یا دسترسی دیگری لازم دارند از افزونه‌ها و پروفایل‌های تأییدشدهٔ میزبان استفاده کنید. در نصب دستی، پروفایل فرمان‌های ثابت همچنان قابل تنظیم است.

در گفتگوهای طولانی، مکو برای اجرای سروری تا سقف ۱۹۲ کیبی‌بایت از پیام‌های کامل اخیر را ارسال می‌کند. تاریخچهٔ کامل روی کامپیوتر باقی می‌ماند. اگر تحویل ناموفق باشد، علت در صفحهٔ Server نمایش داده می‌شود. برای تلاش مجدد پس از رفع خطا، Refresh را انتخاب کنید.

پس از اتصال سرور، در چت پروژه بنویسید «این کار را روی سرور انجام بده» یا پیام را با `/server` شروع کنید. برای انتخاب دقیق ایجنت از `/agent` و برای فایل از `@` استفاده کنید. انتخاب **Server** اجرای مستقیم را فعال می‌کند. مکو تعریف ایجنت، فرزندان، متن مهارت‌ها و گردش‌کارهای انتخاب‌شده را آماده می‌کند. برای پیام‌هایی که به طولانی بودن کار اشاره دارند ممکن است اجرای سروری پیشنهاد شود.

برای اجرای ترجیحی روی کامپیوتر، آن را هم به عنوان کارگر جفت کنید و مدل را روی هر دو دستگاه فعال کنید. در چت **PC + backup** را برای پروژه انتخاب کنید. پیام‌های جدید از طریق سرور هماهنگ می‌شوند. فهرست فایل‌ها را قبل از انتقال مرور کنید. پشتیبان‌گیری خودکار فقط برای مسیرهای تأییدشده فعال است و با انتخاب **This PC** متوقف می‌شود. در پروژه‌های بزرگ، فایل‌ها را جداگانه انتخاب کنید. هر اجرا نسخهٔ فایل‌ها را هنگام شروع ثابت نگه می‌دارد.

در Build از **Run on server** یا **Run on PC + server backup** استفاده کنید. اگر کامپیوتر مشغول است یا ابزار لازم را ندارد، کار می‌تواند از ابتدا روی سرور شروع شود. پس از قطع ارتباط و انقضای مجوز اجرای کامپیوتر، سرور از آخرین مرحله یا پاسخ ثبت‌شده ادامه می‌دهد. نتیجه در چت یا تاریخچهٔ Build قابل مشاهده است. وضعیت **needs_review** یعنی نتیجهٔ یک عمل بیرونی معلوم نیست و تکرار خودکار ممکن است آن را دوباره انجام دهد. کاری که فقط با **This PC** شروع شده یا هنوز در صف محلی است با خاموش شدن کامپیوتر ادامه پیدا نمی‌کند.

### آماده‌سازی خودکار ایجنت‌ها، ابزارها و افزونه‌ها

هنگام اجرای کار از چت پروژه یا Build، مکو افزونه‌های موردنیاز تعریف ایجنت و گردش‌کار را پیدا می‌کند. این شامل افزونه‌های نصب‌شده و افزونه‌هایی است که کاربر خودش ساخته است. فایل‌های بسته، تنظیمات ذخیره‌شده و وابستگی‌های اعلام‌شده به سرور منتقل می‌شوند. نیازی به انتخاب فهرست افزونه‌ها هنگام نصب سرور نیست. اگر سرور قبلاً نصب شده، یک بار آن را از Connection management به‌روزرسانی کنید تا مجوز نصب خودکار برای همان اتصال فراهم شود.

ایجنت‌های فرزند، Skillهای انتخاب‌شده و گردش‌کارهای وابسته نیز همراه تعریف اجرایی منتقل می‌شوند. در VPS مدیریت‌شده، در صورت نبود قابلیت موردنیاز، ابزارهای `perplexity_search`، `summarize_text`، `extract_entities`، `extract_typed_fields` و بینایی صفحه با پروفایل ذخیره‌شدهٔ همان ارائه‌دهنده آماده می‌شوند. مدل متنی انتخاب‌شده که در Worker موجود نیست نیز با تنظیمات API gateway و نام دقیق مدل به‌صورت بستهٔ نسخه‌بندی‌شده آماده می‌شود. مدل یا ابزار انتخاب‌شده در صورت نبود قابلیت حذف نمی‌شود. نصب خودکار پس از آماده‌شدن بسته و اعلام قابلیت توسط Worker، اجرای کار را ادامه می‌دهد. کلیدها در تنظیمات بسته منتقل می‌شوند و در تعریف منتشرشدهٔ ایجنت درج نمی‌شوند.

ابزارهای MCP دارای endpoint HTTPS قابل دسترسی از VPS و بسته‌های npm قابل‌حمل مبتنی بر `npx` نیز به‌صورت خودکار آماده می‌شوند. مسیرهای محلی، سرویس‌های فقط قابل‌دسترسی از همین PC، فایل‌های اجرایی اختصاصی Windows و ابزارهای وابسته به رابط بومی دسکتاپ به نسخهٔ سازگار یا Worker مناسب نیاز دارند. برای ارائه‌دهندهٔ API بدون تنظیمات معتبر نیز باید ابتدا مدل و کلید آن در Models ذخیره شود.

بستهٔ Node با package.json و در صورت وجود package-lock.json و وابستگی‌های محلی vendored نصب می‌شود. بستهٔ Python با محیط مجازی جداگانه، requirements.txt و در صورت وجود pyproject.toml یا setup.py آماده می‌شود. وابستگی‌های اعلام‌نشده، رجیستری خصوصی بدون اعتبارنامه، کتابخانه‌های سیستم‌عامل یا سرویس خارجی نیازمند محیط سازگار هستند. فایل‌های node_modules و محیط مجازی کامپیوتر منتقل نمی‌شوند. حداکثر بستهٔ انتقالی ۱۶ مگابایت است. اسکریپت‌های نصب npm و مراحل ساخت بستهٔ Python با حساب کارگر سرور اجرا می‌شوند. افزونه‌های Node در محیط فایل محدود اجرا می‌شوند و اجازهٔ پردازش فرزند، کتابخانهٔ بومی و worker thread با مجوزهای shell، native و worker در manifest فعال می‌شود. فرمان‌های نیازمند دسکتاپ به میزبان مناسب نیاز دارند.

هر نسخه با محتوای بسته و تنظیمات آن مشخص می‌شود و اجرای پذیرفته‌شده به همان نسخه متصل است. سرور وضعیت نصب را گزارش می‌دهد و فقط فرمان‌های آماده را به کارگر تخصیص می‌دهد. افزونه‌هایی که نیازمند اجرای طولانی هستند تا زمان توقف کارگر در فرایند مشترک خود باقی می‌مانند. در VPS مدیریت‌شده، محیط نصب‌شده و فایل‌های هر نسخه در فضای دائمی کارگر باقی می‌مانند. پس از راه‌اندازی مجدد کارگر، همان نسخه استفاده می‌شود و تنها در صورت ناقص شدن نصب یا تغییر نسخهٔ runtime دوباره آماده می‌شود. در تب Server بخش Extensions وضعیت نصب قابل مشاهده است. برای شنونده‌های انحصاری، نمونهٔ محلی را پیش از شروع روی سرور متوقف کنید.

با اتصال مورد اعتماد، تنظیمات شامل کلیدها و توکن‌ها نیز خودکار منتقل می‌شوند. مدیر سرور به آن‌ها دسترسی دارد. افزونهٔ Python با حساب کارگر سرور اجرا می‌شود. تنها افزونه‌ها و سرورهایی را استفاده کنید که به آن‌ها اعتماد دارید. فراخوانی ایجنت از داخل افزونه فعلاً پاسخ متنی می‌دهد. اجرای فرمان‌های افزونه‌های منتقل‌شده در این نسخه روی کارگر سرور انجام می‌شود.

## راه‌اندازی مستقیم از برنامهٔ ویندوز مکو

در نسخهٔ دسکتاپی که این قابلیت در آن ساخته شده است، فایل اجرایی سرور همراه برنامه بسته‌بندی می‌شود. کاربر فقط به یک VPS لینوکسی دارای systemd (Ubuntu/Debian روی x64 یا ARM64)، دسترسی SSH با رمز یا کلید، و دسترسی root یا sudo نیاز دارد. Windows OpenSSH Client باید در ویندوز در دسترس باشد و VPS باید SSH TCP forwarding را اجازه دهد.

1. در منوی اصلی برنامه تب **Server** کنار Build را باز کنید. IP یا hostname، پورت (معمولاً 22)، نام کاربر و رمز یا فایل کلید SSH را وارد کنید. اگر sudo رمز جداگانه می‌خواهد، آن را در همان فرم وارد کنید. مسیر Settings → Personal Server نیز میانبر ورود به همین تب را دارد.
2. اگر سرور باید ایجنت‌ها و کارهای متنی AI را اجرا کند، ابتدا تنظیمات مدل و API key را در بخش Models ذخیره کنید. گزینهٔ **Preload my saved AI models** مدل‌های متنی ذخیره‌شده را از ابتدا به VPS منتقل می‌کند. با اجرای یک کار روی VPS مدیریت‌شده، مدل و پروفایل موردنیاز در صورت نبود قابلیت به‌طور خودکار آماده می‌شوند. گزینهٔ استفاده از همین رایانه به‌عنوان کارگر نیز به‌صورت جداگانه در دسترس است.
3. **Check VPS** را بزنید و اثرانگشت SSH را بررسی و تأیید کنید. مکو با SSH کلید میزبان Ed25519، ECDSA یا RSA با امضای SHA-2 را مذاکره می‌کند و اثرانگشت مورد تأیید را برای اتصال بعدی پین می‌کند. **Install and connect** را بزنید و منتظر بمانید. نصب‌کننده Node سازگار را در صورت نیاز آماده می‌کند، bundle و سرویس‌های systemd را نصب می‌کند، منتظر worker می‌ماند و دستگاه را خودکار جفت می‌کند. رمز SSH و sudo برای اتصال بعدی نگهداری نمی‌شوند.
4. بعد از وضعیت Connected، در **Build → Server** مکان اجرا را انتخاب کنید و **Queue workflow** را بزنید. وضعیت، لغو، نتایج و تأیید اثر در تب اصلی **Server** دیده می‌شوند و تنظیم زمان‌بندی در Build در دسترس است. در کادر ورودی چت بین **This PC** و **Server** انتخاب کنید و پیام را با دکمهٔ ارسال معمولی بفرستید. حالت Server متن و فایل‌های snapshot مجازِ از پیش همگام‌شده را استفاده می‌کند. کنترل‌های محلی و پیوست تصویر در حالت This PC در دسترس‌اند.

## پایش زندهٔ کارگران و به‌روزرسانی سرور موجود

تب Server هر سه ثانیه وضعیت اتصال، کارگرهای مجاز، heartbeat، قابلیت‌های گزارش‌شده، کار فعال، checkpointها، اجراهای صف‌شده و در انتظار تأیید و تاریخچهٔ اجرا را از هماهنگ‌کننده دریافت می‌کند. Ready به معنی دریافت heartbeat و آزاد بودن کارگر است. Working به معنی lease فعال است. Offline پس از گذشت مهلت heartbeat گزارش می‌شود. در صورت قطع ارتباط، آخرین داده‌های دریافت‌شده با وضعیت ارتباط قطع‌شده مشخص هستند. در تب Server همچنین می‌توانید اجرای فعال را لغو کنید، جزئیات اثر نیازمند تأیید را بررسی کنید و نتیجه یا خطا را ببینید.

اگر VPS پیش از اضافه شدن امکان پایش زنده نصب شده باشد، همان تب پیام **Update your server for live monitoring** را نشان می‌دهد. در **Connection management → Update server to enable live monitoring** مشخصات SSH خود را وارد کنید و **Update server** را بزنید. مکو فایل برنامه را به‌روزرسانی می‌کند، داده‌ها و ثبت دستگاه‌های قبلی را حفظ می‌کند و سرویس‌ها را پس از بررسی سلامت و heartbeat راه‌اندازی می‌کند. به‌روزرسانی با وجود job در حال اجرا متوقف می‌شود. در صورت شکست بررسی سلامت، فایل برنامهٔ قبلی بازگردانده می‌شود. این مسیر برای Linux VPS مدیریت‌شده است.

اگر APT هم‌زمان در حال نصب یا به‌روزرسانی بسته‌های سیستم باشد، مکو برای آزاد شدن قفل هر عملیات تا پنج دقیقه منتظر می‌ماند و همان عملیات را دوباره امتحان می‌کند. آماده‌سازی بسته‌ها پیش از جایگزینی نسخهٔ مکو انجام می‌شود. اگر قفل همچنان فعال باشد، نسخهٔ فعلی مکو باقی می‌ماند و پس از پایان عملیات دیگر می‌توانید Update server را دوباره اجرا کنید.

تونل SSH خصوصی در پس‌زمینه توسط برنامه مدیریت می‌شود و هنگام باز شدن دوبارهٔ مکو و فعالیت همگام‌سازی خودکار وصل می‌شود. اگر پورت محلی قبلی در ویندوز اشغال باشد، مکو خودکار یک پورت آزاد برای تونل انتخاب می‌کند و اتصال جفت‌شده، تنظیمات و کارهای صف‌شده حفظ می‌شوند. پورت HTTP شبکهٔ عمومی VPS باز نمی‌شود. سرویس‌های VPS پس از بسته شدن مکو فعال می‌مانند. گزینهٔ Disconnect اتصال محلی را فراموش می‌کند و خدمات VPS و کارهای پذیرفته‌شده را متوقف نمی‌کند. نصب خودکار فعلی برای VPS لینوکس است. امکان اتصال به یک سرور از پیش نصب‌شده با HTTPS و pairing code در همان تنظیمات وجود دارد.

اگر نصب ناموفق بود، پیام خطا در همان فرم نشان داده می‌شود. رفع مشکل دسترسی SSH یا sudo و اجرای مجدد Install and connect امکان‌پذیر است. اگر نصب و تونل تکمیل شده اما جفت‌سازی ناقص مانده باشد، **Retry pairing** را برای استفاده از کد معتبر قبلی انتخاب کنید. اگر کد منقضی یا مصرف شده است، در **Repair pairing on the existing VPS** مشخصات ورود SSH را دوباره وارد کنید و **Repair pairing** را بزنید. مکو از طریق SSH کد تازه صادر می‌کند و اتصال را با همان نصب موجود تکمیل می‌کند. این عملیات سرویس‌ها را راه‌اندازی مجدد نمی‌کند و داده‌های سرور را حفظ می‌کند. پاسخ‌های API سرور شخصی از تونل خصوصی مستقیم دریافت می‌شوند؛ در صورت خطا، وضعیت HTTP و مسیر درخواست در برنامه نمایش داده می‌شود.

## نصب و مدیریت پیشرفته برای توسعه‌دهندگان و مدیران سرور

فرمان‌های بخش‌های زیر برای نصب دستی، عیب‌یابی، مدیریت مستقل و محیط‌های پیشرفته‌ای هستند که مسیر خودکار دسکتاپ برایشان قابل استفاده نیست.

### ۱. تهیهٔ فایل اجرایی

به Node.js 22.12 یا نسخهٔ جدیدتر از شاخهٔ 22 و npm نیاز است. اگر روی VPS این نسخه نصب نیست، از [بستهٔ رسمی Node.js](https://nodejs.org/en/download) برای معماری سیستم‌عامل خود استفاده کنید. روی رایانهٔ توسعه یا خود VPS، در ریشهٔ همین نسخهٔ سورس اجرا کنید.

~~~bash
npm ci
npm run server:build
node server/dist/mocu.mjs server coverage
node server/dist/mocu.mjs run local server/examples/sum.json server/examples/numbers.json
~~~

خروجی آزمایشی باید مقدار 15 را نشان دهد. فایل یکپارچهٔ سرور در مسیر server/dist/mocu.mjs ساخته می‌شود. برای اجرای آن به node_modules و محیط دسکتاپ مکو نیاز نیست. روی VPS لینوکس ابتدا Node را نصب کنید و با node --version بررسی کنید. اگر مسیر Node با /usr/bin/node متفاوت است، ExecStart هر دو فایل سرویس را مطابق خروجی command -v node تغییر دهید.

## ۲. نصب Linux VPS با systemd

دستورات زیر را در گیت‌چک‌اوت همین نسخه روی VPS مبتنی بر systemd، با کاربری دارای sudo اجرا کنید. در صورت ساخت روی رایانهٔ دیگر، فایل‌های server/dist/mocu.mjs و دو فایل سرویس در server/deploy را به VPS منتقل کنید.

~~~bash
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin mocu-coordinator
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin mocu-worker
sudo install -d -m 0755 /opt/mocu
sudo install -m 0644 server/dist/mocu.mjs /opt/mocu/mocu.mjs
sudo install -d -m 0700 /etc/mocu
sudo install -m 0644 server/deploy/mocu-coordinator.service /etc/systemd/system/
sudo install -m 0644 server/deploy/mocu-worker.service /etc/systemd/system/
sudo sh -c 'umask 077; printf "MOCU_OWNER_TOKEN=%s\n" "$(node /opt/mocu/mocu.mjs server token)" > /etc/mocu/coordinator.env'
sudo systemctl daemon-reload
sudo systemctl enable --now mocu-coordinator.service
sudo systemctl status mocu-coordinator.service
node /opt/mocu/mocu.mjs server doctor
~~~

در نصب موجود مجدداً توکن مالک تولید نکنید، مگر آنکه هدف تعویض کلید باشد. دستورات useradd فقط برای بار اول هستند. سرویس فقط روی 127.0.0.1:8787 گوش می‌کند. مسیر دادهٔ پایدار coordinator، /var/lib/mocu-server است و systemd آن را با مالکیت کاربر سرویس ایجاد می‌کند.

### ثبت و راه‌اندازی کارگر VPS

در نشست SSH مدیر سرور اجرا کنید. ثبت دستگاه، توکن مستقل همان دستگاه را یک بار برمی‌گرداند. آن را در فایل محیطی با دسترسی محدود قرار دهید.

~~~bash
set -a
source <(sudo cat /etc/mocu/coordinator.env)
set +a
PAIR_JSON=$(node /opt/mocu/mocu.mjs device pair vps-worker server)
WORKER_TOKEN=$(printf '%s' "$PAIR_JSON" | node -e 'let s=""; process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>process.stdout.write(JSON.parse(s).token))')
sudo install -m 0600 /dev/null /etc/mocu/worker.env
printf 'MOCU_WORKER_TOKEN=%s\n' "$WORKER_TOKEN" | sudo tee /etc/mocu/worker.env >/dev/null
unset PAIR_JSON WORKER_TOKEN
sudo systemctl enable --now mocu-worker.service
sudo systemctl status mocu-worker.service
node /opt/mocu/mocu.mjs device list
~~~

با device list باید پس از چند ثانیه دستگاه vps-worker با قابلیت build.data.v1 دیده شود. بازگشت سرویس‌ها پس از راه‌اندازی مجدد با systemctl enable فعال شده است. کارگر و هماهنگ‌کننده با حساب‌های جدا کار می‌کنند.

### مدل متن اختیاری

برای اجرای گره Text model یک endpoint سازگار با Chat Completions، نام دقیق مدل و کلید همان سرویس را در فایل محیطی کارگر اضافه کنید. از sudoedit برای تغییر /etc/mocu/worker.env استفاده کنید. نمونه شامل مقادیر فرضی است.

~~~dotenv
MOCU_MODEL_BASE_URL=https://YOUR-PROVIDER/v1
MOCU_MODEL_NAME=YOUR-EXACT-MODEL
MOCU_MODEL_API_KEY=YOUR-API-KEY
~~~

سپس sudo systemctl restart mocu-worker را اجرا کنید. قابلیت مدل با نام دقیق مقایسه می‌شود. گره Build از نوع tool با ref=model و command برابر نام مدل است. ورودی آن شیئی با prompt و system اختیاری است. ارسال به مدل خارجی ممکن است هزینه داشته باشد و دادهٔ ورودی در اختیار ارائه‌دهنده قرار می‌گیرد. سقف هر فراخوانی مدل 1024 توکن خروجی است. گراف حداکثر ۳۲ گرهٔ اثرگذار دارد. ایجنت بدون محدودیت ثابت تعداد دور یا فراخوانی ابزار تا پاسخ نهایی، لغو کار یا خطای واقعی به اجرا ادامه می‌دهد. محدودیت‌های فنی خود مدل و هر درخواست ابزار همچنان برقرار هستند. اگر پس از ثبت نیت و پیش از ذخیرهٔ نتیجه اتصال قطع شود، کار needs_review می‌شود و خودکار تکرار نمی‌شود.

## ۳. اتصال از رایانه به VPS

پورت 8787 را در فایروال عمومی باز نکنید. برای اتصال شخصی از تونل SSH استفاده کنید. در یک ترمینال روی رایانهٔ خود اجرا کنید و آن را باز بگذارید.

~~~bash
ssh -N -L 8787:127.0.0.1:8787 YOUR_USER@YOUR_VPS
~~~

در ترمینال دیگری، نسخهٔ همسان فایل CLI را اجرا کنید. توکن مالک را از /etc/mocu/coordinator.env به‌صورت امن دریافت و فقط در محیط نشست CLI تنظیم کنید.

~~~powershell
$env:MOCU_URL = "http://127.0.0.1:8787"
$env:MOCU_OWNER_TOKEN = Read-Host "Owner token" -MaskInput
node server/dist/mocu.mjs server doctor
node server/dist/mocu.mjs device list
~~~

در دسکتاپ مکو، Build را باز کنید و در گردش‌کار موردنظر گزینهٔ Server را بزنید. URL تونل و توکن مالک را وارد کنید. Publish and run گراف جاری و ورودی را به سرور می‌فرستد؛ Refresh runs وضعیت را برمی‌گرداند؛ Import into Build history نتیجهٔ موفق را با شناسهٔ پایدار محلی ذخیره و رسید ارسال می‌کند. با Schedule on server می‌توان نوبت آیندهٔ یک‌باره یا تکرار هر ۲۴ ساعت/۷ روز را مستقیماً روی سرور ساخت. بستن پنل اجرای ثبت‌شده را متوقف نمی‌کند. توکن مالک در حافظهٔ همان پنل است و برای اتصال مجدد باید وارد شود.

اگر اتصال مستقیم HTTPS را پیکربندی می‌کنید، یک reverse proxy با گواهی معتبر روی VPS و upstream برابر 127.0.0.1:8787 لازم است. تمام عملیات مدیریتی به توکن مالک نیاز دارد. به اتصال خارجی HTTP اعتماد نمی‌شود. توکن worker را برای دسترسی مدیریتی استفاده نکنید.

## ۴. اولین اجرای واقعی

روی VPS یا رایانهٔ متصل، از ریشهٔ مخزن اجرا کنید.

~~~bash
node server/dist/mocu.mjs release publish server/examples/sum.json
~~~

خروجی id انتشار را در request.json قرار دهید. requestId باید برای تکرار درخواست ناشی از قطع ارتباط ثابت و برای اجرای عمدی جدید متفاوت باشد.

~~~json
{
  "v": 1,
  "requestId": "first-sum",
  "releaseId": "COPY-RELEASE-ID",
  "input": [4, 5, 6],
  "placement": {"mode": "server_only", "strategy": "once"}
}
~~~

~~~bash
node server/dist/mocu.mjs plan resolve request.json
node server/dist/mocu.mjs run submit request.json --follow
node server/dist/mocu.mjs runs list
node server/dist/mocu.mjs inbox pull
node server/dist/mocu.mjs inbox receipt RUN-ID
node server/dist/mocu.mjs events pull 0
~~~

حالت‌های مقصد server_only، desktop_only همراه deviceId و حالت‌های auto و hybrid با strategy=once موجود هستند. در auto و hybrid می‌توان prefer برابر desktop یا server تعیین کرد. hybrid.split گره‌ها را جداگانه واگذار می‌کند و hybrid.each دو دستگاه مشخص برای دو خروجی مستقل می‌خواهد. طرح resolve دستگاه‌های ردشده و وضعیت قابلیت/حضور را نشان می‌دهد. دستگاه رایانه نیز می‌تواند با ثبت مستقل نوع desktop و اجرای CLI worker start در ماشین خودش مشارکت کند. در صورت قطع آن، اجرای امن بعد از انقضای واگذاری روی دستگاه مجاز دیگری ادامه می‌یابد.

## ۵. فایل و زمان‌بندی

برای انتشار گزینشی، فایل‌های دقیق را در ریشهٔ موردنظر مشخص کنید. این فرمان به‌صورت خودکار تمام پوشه را ارسال نمی‌کند.

~~~bash
node server/dist/mocu.mjs snapshot publish ./reports sales.json notes.txt
node server/dist/mocu.mjs snapshot show SNAPSHOT-ID
~~~

در request.json فیلد snapshotId را اضافه کنید. برای snapshot کوچک در حالت wrap، در گره ورودی شیء {input, files} در دسترس است. برای پرونده‌های بزرگ‌تر از 256 KiB از snapshotMode برابر workspace استفاده کنید. files شامل path، encoding، hash و content است. برای UTF-8 می‌توانید content را با ابزار parse_json پردازش کنید. برای مثال، outputPath برابر files.0.content به محتوای فایل نخست دسترسی می‌دهد. ترتیب فایل‌ها بر اساس نام تثبیت می‌شود. Snapshot فقط خواندنی و تغییرناپذیر است. مسیرهای .git، .mocu، settings.json و نام‌های شروع‌شونده با .env رد می‌شوند. تغییر فایل محلی نیازمند انتشار نسخهٔ تازه است.

برای ساعت شروع و زمان‌بندی یک‌باره، فایل schedule.json را بسازید و مقدار next را به Unix epoch میلی‌ثانیه در UTC تبدیل کنید. برای محاسبهٔ آن به عنوان نمونه از node -p "Date.parse('2026-12-21T05:30:00Z')" استفاده کنید. intervalMs برابر null برای یک مرتبه و حداقل 60000 برای اجرای دوره‌ای است.

~~~json
{
  "id": "nightly-sum",
  "request": {
    "v": 1,
    "requestId": "schedule-template",
    "releaseId": "COPY-RELEASE-ID",
    "input": [4, 5, 6],
    "placement": {"mode": "server_only", "strategy": "once"}
  },
  "next": 1797800400000,
  "intervalMs": 86400000
}
~~~

~~~bash
node server/dist/mocu.mjs schedule set schedule.json
node server/dist/mocu.mjs schedule list
node server/dist/mocu.mjs schedule pause SCHEDULE-ID
~~~

این زمان‌بندی مستقل از زمان‌بند دسکتاپ است. بعد از خاموشی سرور، نوبت‌های عقب‌افتاده تا سقف ظرفیت صف ثبت می‌شوند. زمان‌بندی محلی متناظر را هم‌زمان فعال نکنید. نوبت‌های سرور با شناسهٔ زمان ثابت ثبت می‌شوند. اجرای بازه‌ای UTC تقویم محلی و تغییر ساعت تابستانی را مدیریت نمی‌کند.

ورودی خارجی نیز از طریق binding set با JSON شامل id و request و سپس event submit با JSON شامل id همان binding، eventKey پایدار و input قابل ثبت است. اندازهٔ graph حداکثر 128 KiB، اندازهٔ درخواست 256 KiB، خروجی هر مرحله 512 KiB، خروجی نهایی 800 KiB و تعداد کارهای فعال هم‌زمان در صف حداکثر 1000 است. برای غیرفعال‌سازی منبع، binding disable BINDING-ID را اجرا کنید. ارسال تکراری با کلید و محتوای یکسان همان run را برمی‌گرداند و محتوای متفاوت تعارض ایجاد می‌کند.

## ۶. نظارت و نگهداری

~~~bash
sudo journalctl -u mocu-coordinator -u mocu-worker -f
node /opt/mocu/mocu.mjs runs show RUN-ID
node /opt/mocu/mocu.mjs runs cancel RUN-ID
node /opt/mocu/mocu.mjs runs abandon RUN-ID
node /opt/mocu/mocu.mjs device revoke DEVICE-ID
~~~

abandon تنها برای کار needs_review است و وضعیت اثر نامعلوم را ثبت می‌کند. قبل از شروع مجدد، نتیجهٔ خارجی را بررسی کنید. لغو یک کار اثر خارجی انجام‌شده را برنمی‌گرداند.

برای پشتیبان‌گیری مشترک داده، هر دو سرویس را تمیز متوقف کنید، /var/lib/mocu-server و فایل‌های پیکربندی محرمانهٔ /etc/mocu را با مالکیت و دسترسی اصلی در محل امن پشتیبان بگیرید و سرویس‌ها را شروع کنید. هنگام ارتقا نیز ابتدا همین کار را انجام دهید. از یک پایگاه فعال روی فایل‌سیستم اشتراکی یا چند نمونهٔ هماهنگ‌کننده استفاده نکنید.

## ۷. اجرای foreground روی Windows

در Windows با Node 22، همان فرمان‌های ساخت قابل اجرا هستند. برای آزمون محلی در PowerShell دو ترمینال باز کنید.

~~~powershell
$env:MOCU_OWNER_TOKEN = node server/dist/mocu.mjs server token
$env:MOCU_SERVER_DATA = "C:\MocuServer\data"
node server/dist/mocu.mjs server start
~~~

در ترمینال دوم توکن مالک همان نشست را به‌صورت امن وارد کنید و device pair win-worker server را اجرا کنید. مقدار token خروجی را در متغیر MOCU_WORKER_TOKEN همان نشست تنظیم و worker start را اجرا کنید. برای سرویس پس‌زمینه Windows از بخش نصب Windows Service پایین استفاده کنید.

## ۸. نصب Windows Service

فایل‌های نصب بر اساس قرارداد [WinSW 2.x](https://github.com/winsw/winsw/blob/v2/doc/xmlConfigFile.md) آماده شده‌اند. نسخهٔ ۲ باینری معتبر WinSW را از [صفحهٔ انتشار رسمی](https://github.com/winsw/winsw/releases) دریافت کنید. روی Windows Server در PowerShell مدیریتی، پس از ساخت سرور اجرا کنید.

~~~powershell
.\server\deploy\install-windows.ps1 -WinSW 'C:\Downloads\WinSW-x64.exe'
Get-Service MocuCoordinator,MocuWorker
~~~

اسکریپت دو سرویس مجزا با LocalService و NetworkService ایجاد می‌کند. مسیر پیش‌فرض C:\ProgramData\MocuServer است. فایل‌های service.json حاوی اسرار هستند و پوشه‌ها ACL محدود دارند. راه‌اندازی مجدد با Restart-Service امکان‌پذیر است. کارگر گرافیکی باید در نشست کاربر با جفت‌سازی مستقل اجرا شود؛ سرویس Windows در نشست پس‌زمینه است. اسکریپت در مخزن از نظر نحو بررسی شده، ولی نصب واقعی Windows Service روی سرور مقصد هنوز باید آزمایش شود.

## ۹. جفت‌سازی محدود کلاینت و کارگر

توکن مالک فقط برای مدیریت است. برای جفت‌سازی یک‌بارمصرف با انقضای ده دقیقه، فایل pairing.json بسازید. مثال زیر به یک کلاینت اجازهٔ اجرای داده روی vps-worker می‌دهد. برای مدل و ابزار، capability دقیق را با CLI محاسبه و به capabilities اضافه کنید.

~~~bash
node server/dist/mocu.mjs capability model YOUR-EXACT-MODEL
node server/dist/mocu.mjs capability tool mcp your-mcp echo
node server/dist/mocu.mjs capability tool extension your-extension command
~~~

~~~json
{"id":"my-desktop","role":"client","kind":"desktop","scope":"reports","capabilities":["build.data.v1"],"devices":["vps-worker"]}
~~~

~~~bash
node server/dist/mocu.mjs pairing create pairing.json
node server/dist/mocu.mjs pairing redeem PAIRING-CODE
~~~

در Build، پنل Server را باز کنید و کد یک‌بارمصرف را در Pair client وارد کنید. برای حالت CLI، توکن محدود خروجی را در MOCU_CLIENT_TOKEN قرار دهید. هر scope به منابع و نتایج خودش دسترسی دارد؛ کلاینت نمی‌تواند دستگاه یا قابلیت خارج از grant انتخاب کند. owner می‌تواند client revoke CLIENT-ID را اجرا کند. برای لغو مجوز یک release یا snapshot در scope، فرمان resource revoke FILE با JSON شامل scope، kind و id اجرا می‌شود. کارهای فعال و اتوماسیون مرتبط با همان منبع متوقف می‌شوند؛ انتشار تازه از سوی کلاینت همچنان به grant او بستگی دارد. توکن محدود روی دسکتاپ در ذخیره‌سازی محلی برنامه باقی می‌ماند؛ آن را مانند اعتبارنامهٔ برنامه محافظت کنید.

برای کارگر محدود، role را worker، kind را desktop یا server و capabilities را برابر فهرست مجاز قرار دهید. در دسکتاپ، Desktop execution worker را باز کنید، کد worker، مدل دقیق و فهرست JSON ابزارهای محلی مجاز را وارد کنید. مثال:

~~~json
[
  {"kind":"extension","ref":"your.extension.id","command":"your-command"},
  {"kind":"mcp","ref":"local-mcp-id","command":"echo"},
  {"kind":"tool","ref":"desktop_vision_action","command":"desktop_vision_action"}
]
~~~

کارگر دسکتاپ در پنجرهٔ چت مکو با ارتباط خروجی کار می‌کند. ابزار گرافیکی فقط در صورت رؤیت پنجره در قابلیت‌ها قرار می‌گیرد. تأیید قابلیت عملی یک نشست قفل‌نشده در همه سیستم‌عامل‌ها هنوز نیازمند آزمون محیط مقصد است.

## ۱۰. اجرای عمومی و پروفایل میزبان

فایل JSON خصوصی پروفایل ابزار را در میزبان worker تعریف و مسیر مطلق آن را در MOCU_HOST_PROFILE قرار دهید. این پرونده از طریق انتشار release از دسکتاپ به میزبان ارسال نمی‌شود. نمونهٔ Linux با مسیرهای فرضی:

~~~json
{
  "tools": [
    {"kind":"tool","ref":"terminal_executor","command":"report","driver":"process","process":{"executable":"/usr/bin/python3","args":["/opt/mocu/tools/report.py"]}},
    {"kind":"extension","ref":"example.extension","command":"transform","driver":"extension","process":{"executable":"/usr/bin/node","args":["/opt/mocu/extensions/example/index.cjs"]},"configEnv":{"apiKey":"EXAMPLE_API_KEY"}},
    {"kind":"mcp","ref":"example-mcp","command":"search","driver":"mcp","transport":"streamable-http","url":"https://YOUR-MCP/mcp","tokenEnv":"EXAMPLE_MCP_TOKEN"},
    {"kind":"tool","ref":"speech","command":"synthesize","driver":"http","url":"https://YOUR-PROVIDER/v1/audio/speech","tokenEnv":"MEDIA_API_KEY","format":"binary","fixed":{"model":"YOUR-SPEECH-MODEL"}}
  ]
}
~~~

فرایندها با executable و آرگومان ثابت بدون shell شروع می‌شوند؛ ورودی JSON از stdin دریافت می‌شود. عامل مدل امکان تغییر اجرایی یا مقصد HTTP را ندارد. افزونه با JSON-RPC extension.execute فراخوانی می‌شود؛ callback مدل وقتی allowModel صریحاً فعال باشد مجاز است و سایر callbackهای افزونه نیازمند adapter مستقل هستند. MCP در stdio، Streamable HTTP و SSE با SDK موجود اجرا می‌شود. ابزار provider با format=json، binary یا multipart قابل تعریف است. محدودهٔ پاسخ HTTP رسانه 384 KiB خام است؛ نتیجهٔ سریال‌شده باید در سقف checkpoint و خروجی نهایی نیز جا شود. برای multipart ورودی file شامل content باینری base64، filename و mime صوتی است.

برای چند مدل به جای متغیرهای یک مدل، MOCU_MODELS را به مسیر JSON خصوصی پروفایل‌های مدل قرار دهید:

~~~json
[
  {"name":"model-a","base":"https://YOUR-PROVIDER/v1","keyEnv":"MODEL_A_KEY"},
  {"name":"model-b","base":"https://YOUR-PROVIDER/v1","keyEnv":"MODEL_B_KEY"}
]
~~~

مدل‌ها با نام دقیق اعلام می‌شوند. اسرار در محیط میزبان تنظیم می‌شوند. از پروفایل‌های مورد اعتماد، حساب محدود و sandbox سیستم‌عامل برای برنامه‌های خارجی استفاده کنید. در کار گرافیکی میزبان Node، فقط پروفایل process دارای sessionProbe و نشست فعلی قابل استفاده است؛ probe باید دسترسی عملی نشست را کنترل کند.

Build هنگام انتشار تعریف Agent و Skill منتخب و دستورهای MCP/extension را جمع می‌کند. کودک‌های ایجنت و زیرسیستم‌های صریح در بستهٔ وابستگی قرار می‌گیرند. برای Decision نام مدل خوانا و دقیق را روی کارت تنظیم کنید. ابزارهای filesystem، documents، notes و memory در server snapshot کار می‌کنند؛ تغییر نوشته‌شده ابتدا changeset تولید می‌کند. پیکربندی‌های واقعی ابزارهای سرویس بیرونی باید جداگانه روی worker تهیه شوند.

برای اجرای CLI در scope جفت‌شده:

~~~bash
node server/dist/mocu.mjs client me
node server/dist/mocu.mjs client publish server/examples/sum.json
node server/dist/mocu.mjs client submit request.json --follow
node server/dist/mocu.mjs client runs
node server/dist/mocu.mjs client inbox
node server/dist/mocu.mjs client receipt RUN-ID
~~~

## ۱۱. مسیرهای تقسیم‌شده، سیاست و تأیید

برای تقسیم گره‌ها از placement.mode=hybrid و strategy=split استفاده کنید. روی هر گره می‌توانید placement با mode، deviceId و prefer مشخص کنید. هر گره به درخواست فرزند پایدار تبدیل و خروجی آن به مرحله بعد داده می‌شود. برای اجرای مستقل روی دو دستگاه از حالت زیر استفاده کنید:

~~~json
{"mode":"hybrid","strategy":"each","eachDevices":["vps-worker","desktop-worker"],"allowDuplicateEffects":false}
~~~

برای گراف اثرگذار، true باید تنها پس از انتخاب صریح دو مقصد و پذیرش اجرای دوگانه تنظیم شود. نتیجهٔ دو شاخه در والد تجمیع می‌شود و صندوق یک نتیجهٔ والد دارد.

سیاست‌های ذخیره‌شده با revision کنترل می‌شوند. مالک می‌تواند با policy set FILE مقدار scope، level، id، expected و definition را ثبت کند. مثال:

~~~json
{"scope":"reports","level":"project","id":"sales","expected":0,"definition":{"defaults":{"mode":"hybrid","strategy":"once","prefer":"server"},"hardDevices":["vps-worker","desktop-worker"]}}
~~~

در درخواست، policyContext می‌تواند project، agent، system، automation، task و node داشته باشد. override=true تنظیم یک‌باره را مقدم می‌کند؛ قیود سخت همچنان برقرارند.

در درخواست approval=effectful را برای تأیید قبل از گره‌های دارای اثر خارجی تنظیم کنید. سرور پارامتر ورودی، نسخهٔ انتشار و شناسهٔ گره را ثبت می‌کند. برای دیدن و حل درخواست:

~~~bash
node server/dist/mocu.mjs approval list
node server/dist/mocu.mjs approval resolve APPROVAL-ID approve
node server/dist/mocu.mjs client approvals
node server/dist/mocu.mjs client approval APPROVAL-ID deny
~~~

در ابزارهای پویا، تأیید فعلی در مرز گره ایجنت ثبت می‌شود. فهرست ابزارها همچنان مستقل از مدل اعمال می‌شود. اثر خارجیِ نامعلوم نیازمند review است؛ شروع دوباره فقط با تصمیم جدید انجام شود.

## ۱۲. همگام‌سازی پروژه و تغییر فایل

نام دقیق فایل‌های مجاز را در config محلی تعیین کنید؛ برای نمونه project.json:

~~~json
{"id":"sales","root":"C:/Users/YOU/Documents/sales","paths":["sales.json","reports/summary.md"],"emitFileSignals":true}
~~~

root فقط روی میزبان کلاینت نگهداری می‌شود. فایل تا 16 MiB و مجموع snapshot تا 64 MiB از طریق قطعات 256 KiB و SHA-256 منتقل می‌شود. آپلود نیمه‌کاره با همان هش فقط قطعات گم‌شده را بارگذاری می‌کند. درخواست‌های snapshot بزرگ باید snapshotMode برابر workspace داشته باشند تا فایل‌ها جداگانه و تحت واگذاری به worker برسند. ابزار فایل می‌تواند بخش مشخصی را با offset و length بخواند.

~~~bash
node server/dist/mocu.mjs project push project.json
node server/dist/mocu.mjs client project-head sales
node server/dist/mocu.mjs project watch project.json
node server/dist/mocu.mjs project apply sales RUN-ID
node server/dist/mocu.mjs project pull project.json
~~~

در صورت تعارض، هیچ فایل متعارض خودکار بازنویسی نمی‌شود و نتیجهٔ server در اجرای ثبت‌شده باقی می‌ماند. ابتدا نسخه‌های طرفین را بررسی کنید. journal محلی و نسخهٔ پشتیبان تغییرات در .mocu/server-sync یا پوشهٔ پشتیبان دسکتاپ ثبت می‌شوند. در پنل Server می‌توانید Project file synchronization را برای ریشه و فایل‌های انتخابی فعال و آخرین snapshot تأییدشده را برای کار انتخاب کنید. تعارض‌ها در سطح فایل تشخیص داده می‌شوند؛ ادغام سه‌طرفهٔ عمومی هنوز فعال نیست. نتیجهٔ changeset با دکمهٔ Apply به پروژهٔ تعیین‌شده وارد می‌شود.

برای چت متنی، مقصد Server را در نوار کنترل کادر ورودی انتخاب کنید و پیام را با Send ارسال کنید؛ در صورت وجود پروژهٔ همگام‌شده، snapshot تأییدشده به آن پیوست می‌شود. وضعیت تحویل، صف، اجرای فعال یا نتیجهٔ پیام در همان کادر ورودی و تب Server قابل پیگیری است. متن پاسخ در گفت‌وگوی مبدأ برمی‌گردد. انتخاب اختیاری پاسخ صوتی سرور در Connection management متن پیاده‌شده را ارسال می‌کند؛ ضبط و پخش و STT/TTS فعلی همچنان در مسیر صوتی دسکتاپ هستند.

### اشتراک دائمی فایل و پوشه (Live file shares)

در تب **Server → Live file shares** یک فایل یا پوشهٔ محلی انتخاب کنید. گزینهٔ **Two-way** تغییرات هر دو طرف را منتقل می‌کند. برای یک تولیدکنندهٔ مشخص، **PC → Server** یا **Server → PC** را انتخاب کنید. مسیر اختیاری سرور نسبت به ریشهٔ فضای اشتراک است (`/var/lib/mocu-shares` در VPS لینوکسی مدیریت‌شده). اگر آن را خالی بگذارید، مکو یک پوشهٔ اختصاصی می‌سازد و مسیر کامل سرور را نشان می‌دهد. برای فایل می‌توانید نام متفاوتی در سرور مشخص کنید، مانند `economic/events.db`. برای استفاده از فایل‌ها یا پوشه‌های موجود خارج از ریشهٔ اشتراک، مدیر سرور باید فضای مجاز را تنظیم کند یا تولیدکننده و مصرف‌کننده را به مسیر اشتراک منتقل کند.

مکو هنگام باز بودن برنامه تقریباً هر پنج ثانیه دو طرف را بررسی می‌کند. فایل‌ها و پوشه‌های جدید، تغییر محتوا و حذف‌ها منتقل می‌شوند. در صورت قطع ارتباط، پس از اتصال دوباره تطبیق از آخرین وضعیت مشترک ادامه پیدا می‌کند. اگر هر دو طرف یک مسیر را تغییر داده باشند، نسخه‌ها حفظ می‌شوند تا کاربر یکی را انتخاب کند. در حالت یک‌طرفه نیز تغییر مستقل مقصد برای بررسی متوقف می‌شود. **Pause** انتقال را متوقف می‌کند، **Resume** ادامه می‌دهد و **Remove** اتصال اشتراک را حذف می‌کند، در حالی که فایل‌های موجود حفظ می‌شوند. مسیرهای پیوندی پشتیبانی نمی‌شوند.

ایجنت پروژه می‌تواند اشتراک‌های موجود را با `live_share_manager` پیدا کند و برای داده‌های مشترک دائمی، با تأیید کاربر اشتراک جدید بسازد. هنگام تنظیم ایجنت‌ها، از مسیر واقعی همان دستگاه استفاده کنید. ایجنت سرور می‌تواند با ابزار ترمینال به فضای اشتراک VPS دسترسی داشته باشد. برای نصب دستی، `MOCU_SHARE_ROOT` را به پوشه‌ای مجاز برای فرایند coordinator و فرایندهایی که از فایل‌ها استفاده می‌کنند تنظیم کنید.

اگر ایجاد پوشهٔ اشتراک در نصب مدیریت‌شده با خطای مجوز مواجه شد، ابتدا نسخهٔ بستهٔ سرور و وضعیت به‌روزرسانی را بررسی کنید. در کد توسعه، ایجاد پوشه دیگر بیت setgid را به‌صورت صریح تعیین نمی‌کند و از ارث‌بری گروه ریشهٔ اشتراک استفاده می‌کند؛ تأیید عملکرد روی VPS هنوز باقی است. برای رفع خطا، محدودیت امنیتی سرویس را غیرفعال نکنید.

همگام‌سازی در سطح فایل انجام می‌شود. برای پایگاه‌داده‌های فعال، تولیدکننده باید نسخهٔ سازگار و کامل (برای نمونه خروجی backup پایگاه‌داده) را در مسیر اشتراک منتشر کند و مصرف‌کننده همان نسخه را بخواند. فایل اصلی SQLite که با WAL فعال نوشته می‌شود و نوشتن هم‌زمان دو پایگاه‌داده نیازمند سازوکار تراکنشی جداگانه است.

## ۱۳. اتوماسیون و انتقال مالکیت

در پنل Build قسمت Transfer local schedules نوبت آیندهٔ محلی را به کلاینت جفت‌شده واگذار می‌کند. ابتدا مالکیت محلی متوقف می‌شود، سپس سرور با شناسهٔ ثابت ثبت می‌کند. Return to desktop پس از توقف سرور و دریافت next معتبر، مالکیت را برمی‌گرداند. Transfer local triggers برای قواعد فعال سیستم نیز ثبت و ارسال رویداد را به scope منتخب وصل می‌کند. کد pending handoff در دیسک باقی می‌ماند تا پس از برگشت ارتباط ادامه یابد.

تقویم سرور calendar با zone از IANA، frequency روزانه/هفتگی/ماهانه، hour، minute، weekdays و day اختیاری کار می‌کند. زمان UTC ورودی اولین نوبت را تعیین می‌کند. هنگام ساعت تکراری DST اولین وقوع و در ساعت حذف‌شده انتقال به جلو انجام می‌شود.

از CLI می‌توانید client schedule FILE، client schedules، client pause-schedule ID را استفاده کنید. ورودی قاعده server شامل id، rule مطابق قرارداد Trigger موجود، request و conditionModel اختیاری است. ارسال signal شامل id، type، time، origin، text، data و chain اختیاری است.

~~~bash
node server/dist/mocu.mjs client rule rule.json
node server/dist/mocu.mjs client signal event.json
node server/dist/mocu.mjs client rules
node server/dist/mocu.mjs client disable-rule RULE-ID
~~~

## ۱۴. آمار، پشتیبان‌گیری و پاک‌سازی

~~~bash
node /opt/mocu/mocu.mjs server stats
sudo -u mocu-coordinator env MOCU_SERVER_DATA=/var/lib/mocu-server node /opt/mocu/mocu.mjs server backup /var/lib/mocu-server/backup.sqlite
node /opt/mocu/mocu.mjs server prune 2026-01-01T00:00:00Z
~~~

prune پیش‌فرض فهرست واجدان شرایط پاک‌سازی را نمایش می‌دهد. تنها اجرای صریح با --apply محتوای اجرایی نتایج قدیمیِ دریافت‌شده را پاک و شناسه و هش درخواست را حفظ می‌کند. کار فعال، تحویل‌نشده یا اثر نامعلوم پاک نمی‌شود. پاک‌سازی مستقل retention برای همه blobها و اسرار هنوز کامل نیست.

برای بازیابی، مسیر دادهٔ تازه انتخاب کنید؛ روی پایگاه موجود restore نکنید.

~~~bash
export MOCU_SERVER_DATA=/var/lib/mocu-restored
node /opt/mocu/mocu.mjs server restore /path/to/backup.sqlite
~~~

پس از شروع هماهنگ‌کننده با مسیر تازه، recovery_hold مانع اجرای نوبت‌های بازیابی‌شده می‌شود و وضعیت کارهای فعال قدیم نیازمند بررسی است. پس از تطبیق آثار خارجی، مالک می‌تواند server resume-after-restore را اجرا کند؛ زمان‌بندی‌ها و قواعد بازیابی‌شده ابتدا متوقف هستند.

## وضعیت پوشش و آزمون

نسخهٔ فعلی شامل هستهٔ قابل حمل و مسیرهای مستقل Node و دسکتاپ، جفت‌سازی، انتشار منابع، همگام‌سازی انتخابی فایل با تعارض، مسیرهای اجرای تک‌نتیجه/تقسیم/دو اجرا، ایجنت قابل انتشار، ابزارهای پروفایل، Trigger و Calendar، approval و پشتیبان‌گیری است. CLI server coverage جزئیات دقیق محدودیت هر دسته را ارائه می‌دهد.

برابری کامل با همهٔ ابزارهای عادی چت/پروژه و همه callbackهای SDK افزونه، تعامل گرافیکی حقیقی روی نشست قفل‌شده یا چند دستگاه، پردازش مستقیم همهٔ رسانه‌ها بدون پروفایل، انتقال خودکار همهٔ وابستگی‌های ناشناخته و نصب عملی روی VPS واقعی به اعتبارسنجی/تکمیل بیشتر نیاز دارند. قابلیت‌های میزبان باید صریحاً آماده و مجاز باشند. گزارش در plans مخزن ثبت شده است.
