from django.urls import path

from . import views

urlpatterns = [
    path("chat/conversations", views.ConversationsView.as_view()),
    path("chat/unread", views.UnreadView.as_view()),
    path("chat/contacts", views.ContactsView.as_view()),
    path("chat/rooms", views.RoomsView.as_view()),
    path("chat/rooms/<int:pk>", views.RoomDetailView.as_view()),
    path("chat/direct", views.DirectView.as_view()),
    path("chat/conversations/<int:pk>/messages", views.MessagesView.as_view()),
    path("chat/conversations/<int:pk>/read", views.ReadView.as_view()),
    path("chat/attachments/<int:pk>", views.AttachmentView.as_view()),
]
