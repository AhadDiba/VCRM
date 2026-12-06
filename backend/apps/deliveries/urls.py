from django.urls import path

from . import views

urlpatterns = [
    path("deliveries", views.DeliveryListCreateView.as_view(), name="deliveries"),
    path("deliveries/pending-count", views.DeliveryPendingCountView.as_view(), name="deliveries-pending-count"),
    path("deliveries/<int:pk>", views.DeliveryDetailView.as_view(), name="delivery-detail"),
    path("deliveries/<int:pk>/confirm", views.DeliveryConfirmView.as_view(), name="delivery-confirm"),
    path("deliveries/<int:pk>/reject", views.DeliveryRejectView.as_view(), name="delivery-reject"),
]
