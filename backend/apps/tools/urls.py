from django.urls import path

from . import views

urlpatterns = [
    path("tools", views.ToolListCreateView.as_view(), name="tools"),
    path("tools/mine", views.MyToolsView.as_view(), name="tools-mine"),
    path("tools/<int:pk>", views.ToolDetailView.as_view(), name="tool-detail"),
    path("tools/<int:pk>/handover", views.ToolHandoverView.as_view(), name="tool-handover"),
    path("tools/<int:pk>/return", views.ToolReturnView.as_view(), name="tool-return"),
    path("tools/<int:pk>/history", views.ToolHistoryView.as_view(), name="tool-history"),
    path("projects/<int:pk>/tools", views.ProjectToolsView.as_view(), name="project-tools"),
]
