from django.urls import path

from . import views

urlpatterns = [
    path("payments", views.PaymentListCreateView.as_view(), name="payments"),
    path("payments/summary", views.PaymentSummaryView.as_view(), name="payments-summary"),
    path("payments/<int:pk>", views.PaymentDetailView.as_view(), name="payment-detail"),
]
