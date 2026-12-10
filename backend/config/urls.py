from django.urls import include, path

api_v1 = [
    path("", include("apps.core.urls")),
    path("", include("apps.accounts.urls")),
    path("", include("apps.projects.urls")),
    path("", include("apps.announcements.urls")),
    path("", include("apps.tasks.urls")),
    path("", include("apps.chat.urls")),
    path("", include("apps.tools.urls")),
    path("", include("apps.deliveries.urls")),
    path("", include("apps.finance.urls")),
    path("", include("apps.audit.urls")),
    path("", include("apps.reports.urls")),
]

urlpatterns = [path("api/v1/", include(api_v1))]

handler404 = "apps.core.views.not_found"
handler500 = "apps.core.views.server_error"
