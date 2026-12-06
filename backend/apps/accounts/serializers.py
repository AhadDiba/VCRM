from rest_framework import serializers

from .access import get_grants
from .models import User


class LoginSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=64)
    password = serializers.CharField(max_length=128, trim_whitespace=False)


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(max_length=128, trim_whitespace=False)
    new_password = serializers.CharField(max_length=128, trim_whitespace=False)


class ProjectBriefSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    name = serializers.CharField()


class MeSerializer(serializers.ModelSerializer):
    full_name = serializers.CharField(read_only=True)
    projects = serializers.SerializerMethodField()
    permissions = serializers.SerializerMethodField()
    is_super_admin = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id", "username", "first_name", "last_name", "full_name", "theme",
            "projects", "permissions", "is_super_admin", "last_login",
        ]

    def get_projects(self, obj):
        return ProjectBriefSerializer(obj.projects.filter(is_active=True), many=True).data

    def get_permissions(self, obj):
        return get_grants(obj).as_dict()

    def get_is_super_admin(self, obj):
        return get_grants(obj).is_super_admin


class ThemeSerializer(serializers.Serializer):
    theme = serializers.ChoiceField(choices=User.Theme.choices)


class UserListSerializer(serializers.ModelSerializer):
    full_name = serializers.CharField(read_only=True)
    projects = ProjectBriefSerializer(many=True, read_only=True)
    is_super_admin = serializers.BooleanField(read_only=True)

    class Meta:
        model = User
        fields = [
            "id", "username", "first_name", "last_name", "full_name", "is_active",
            "projects", "is_super_admin", "created_at", "last_login",
        ]


class UserCreateSerializer(serializers.Serializer):
    username = serializers.RegexField(
        r"^[A-Za-z0-9_.\-]{3,64}$",
        error_messages={"invalid": "نام کاربری فقط می‌تواند شامل حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط باشد (۳ تا ۶۴ کاراکتر)."},
    )
    password = serializers.CharField(max_length=128, trim_whitespace=False)
    first_name = serializers.CharField(max_length=100)
    last_name = serializers.CharField(max_length=100)
    project_ids = serializers.ListField(child=serializers.IntegerField(), allow_empty=True, default=list)
    is_active = serializers.BooleanField(default=True)


class UserUpdateSerializer(serializers.Serializer):
    username = serializers.RegexField(
        r"^[A-Za-z0-9_.\-]{3,64}$",
        required=False,
        error_messages={"invalid": "نام کاربری فقط می‌تواند شامل حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط باشد (۳ تا ۶۴ کاراکتر)."},
    )
    first_name = serializers.CharField(max_length=100, required=False)
    last_name = serializers.CharField(max_length=100, required=False)
    project_ids = serializers.ListField(child=serializers.IntegerField(), required=False)


class SetPasswordSerializer(serializers.Serializer):
    password = serializers.CharField(max_length=128, trim_whitespace=False)
