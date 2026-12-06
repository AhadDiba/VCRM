"""سیگنال‌های دامنه تسک. پس از Commit تراکنش ارسال می‌شوند.

مرحله ۳ (اعلان داخلی و WebSocket) به این سیگنال‌ها گوش می‌دهد؛ ماژول تسک وابستگی به آن ندارد.
"""

from django.dispatch import Signal

# kwargs: task, user_ids (کاربرانی که تازه مسئول شده‌اند؛ برای تسک پروژه‌ای اعضای لحظه تخصیص)، actor
task_assigned = Signal()
# kwargs: task, from_status, to_status, actor, note
task_status_changed = Signal()
# kwargs: task, report, actor
task_reported = Signal()
