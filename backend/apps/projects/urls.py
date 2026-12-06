from django.urls import path

from . import views

urlpatterns = [
    path("projects", views.ProjectListCreateView.as_view(), name="projects"),
    path("projects/<int:pk>", views.ProjectDetailView.as_view(), name="project-detail"),
    path("projects/<int:pk>/members", views.ProjectMembersView.as_view(), name="project-members"),
    path("projects/<int:pk>/activity", views.ProjectActivityView.as_view(), name="project-activity"),
]
