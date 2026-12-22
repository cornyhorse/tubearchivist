"""channel serializers"""

# pylint: disable=abstract-method

from channel.models import EmbyNumbering, EmbyShow, Source
from common.serializers import PaginationSerializer, ValidateUnknownFieldsMixin
from download.serializers import DownloadRuleSerializer
from rest_framework import serializers
from video.src.constants import VideoTypeEnum


class ChannelOverwriteSerializer(
    ValidateUnknownFieldsMixin, serializers.Serializer
):
    """serialize channel overwrites"""

    download_format = serializers.CharField(required=False, allow_null=True)
    # 0: never, null: as set for all channels
    autodelete_days = serializers.IntegerField(
        required=False, allow_null=True, min_value=0
    )
    index_playlists = serializers.BooleanField(required=False, allow_null=True)
    integrate_sponsorblock = serializers.BooleanField(
        required=False, allow_null=True
    )
    subscriptions_channel_size = serializers.IntegerField(
        required=False, allow_null=True
    )
    subscriptions_live_channel_size = serializers.IntegerField(
        required=False, allow_null=True
    )
    subscriptions_shorts_channel_size = serializers.IntegerField(
        required=False, allow_null=True
    )


class ChannelSerializer(serializers.Serializer):
    """serialize channel"""

    channel_id = serializers.CharField()
    source = serializers.ChoiceField(
        choices=Source.values,
        required=False,
        help_text=(
            "archive: made from files on disk, nothing to refresh, check "
            "or download from YouTube"
        ),
    )
    channel_active = serializers.BooleanField()
    channel_banner_url = serializers.CharField(allow_null=True, required=False)
    channel_thumb_url = serializers.CharField(allow_null=True, required=False)
    channel_tvart_url = serializers.CharField(allow_null=True, required=False)
    channel_description = serializers.CharField(
        allow_null=True, required=False
    )
    channel_last_refresh = serializers.CharField()
    channel_name = serializers.CharField()
    channel_overwrites = ChannelOverwriteSerializer(required=False)
    channel_subs = serializers.IntegerField()
    channel_subscribed = serializers.BooleanField()
    channel_tags = serializers.ListField(
        child=serializers.CharField(), required=False
    )
    channel_tabs = serializers.ListField(
        child=serializers.ChoiceField(VideoTypeEnum.values_known())
    )
    emby_numbering = serializers.ChoiceField(
        choices=EmbyNumbering.values, required=False
    )
    emby_show = serializers.ChoiceField(
        choices=EmbyShow.values,
        required=False,
        help_text=(
            "own show in Emby: auto = subscribed channels only; never: its "
            "videos are in the Other videos show"
        ),
    )
    download_rule = DownloadRuleSerializer(required=False, allow_null=True)
    auto_download = serializers.BooleanField(
        required=False,
        help_text=(
            "a check downloads what the rules allow; off: found videos wait"
        ),
    )
    emby_tags = serializers.ListField(
        child=serializers.CharField(max_length=64, allow_blank=True),
        required=False,
        max_length=20,
        help_text=(
            "Emby tags written to the show; none hides it from Emby users "
            "limited to tagged items"
        ),
    )
    _index = serializers.CharField(required=False)
    _score = serializers.IntegerField(required=False)


class ChannelCountsSerializer(serializers.Serializer):
    """videos of a channel by state"""

    downloaded = serializers.IntegerField()
    queued = serializers.IntegerField(help_text="found, waiting to download")
    ignored = serializers.IntegerField()
    errors = serializers.IntegerField(help_text="found, download failed")


class ChannelListItemSerializer(ChannelSerializer):
    """a channel table row"""

    counts = ChannelCountsSerializer()
    rule_summary = serializers.CharField(
        allow_null=True,
        help_text="badge text of the channel's own rule; null: the default",
    )
    latest_upload = serializers.DateTimeField(
        allow_null=True, help_text="newest published of its videos"
    )


class ChannelListSerializer(serializers.Serializer):
    """serialize channel list"""

    data = ChannelListItemSerializer(many=True)
    paginate = PaginationSerializer()


class ChannelListQuerySerializer(serializers.Serializer):
    """serialize list query"""

    filter = serializers.ChoiceField(
        choices=["subscribed", "unsubscribed"], required=False
    )
    q = serializers.CharField(
        required=False, help_text="search name, @handle or channel id"
    )
    has_queued = serializers.BooleanField(required=False, allow_null=True)
    has_rule = serializers.BooleanField(required=False, allow_null=True)
    has_errors = serializers.BooleanField(required=False, allow_null=True)
    auto_download = serializers.BooleanField(required=False, allow_null=True)
    emby_tag = serializers.CharField(
        required=False, help_text="only those with this Emby tag"
    )
    sort = serializers.ChoiceField(
        choices=[
            "name",
            "subscribed",
            "downloaded",
            "queued",
            "ignored",
            "latest_upload",
            "last_checked",
        ],
        required=False,
        default="name",
    )
    order = serializers.ChoiceField(
        choices=["asc", "desc"], required=False, default="asc"
    )
    page = serializers.IntegerField(required=False)
    page_size = serializers.IntegerField(
        required=False, min_value=1, max_value=100
    )


class ChannelSubscribeItemSerializer(serializers.Serializer):
    """subscribe or unsubscribe one channel"""

    channel_id = serializers.CharField()
    channel_subscribed = serializers.BooleanField()


class ChannelBulkSubscribeSerializer(serializers.Serializer):
    """subscribe or unsubscribe a list of channels"""

    data = ChannelSubscribeItemSerializer(many=True)


class ChannelUpdateSerializer(serializers.Serializer):
    """update channel"""

    channel_subscribed = serializers.BooleanField(required=False)
    channel_overwrites = ChannelOverwriteSerializer(required=False)
    emby_numbering = serializers.ChoiceField(
        choices=[
            EmbyNumbering.DATE,
            EmbyNumbering.YEAR_FROZEN,
            EmbyNumbering.ABSOLUTE_FROZEN,
        ],
        required=False,
    )
    emby_show = serializers.ChoiceField(
        choices=EmbyShow.values,
        required=False,
        help_text=(
            "own show in Emby: auto = subscribed channels only; never: its "
            "videos are in the Other videos show"
        ),
    )
    download_rule = DownloadRuleSerializer(required=False, allow_null=True)
    auto_download = serializers.BooleanField(
        required=False,
        help_text=(
            "a check downloads what the rules allow; off: found videos wait"
        ),
    )
    emby_tags = serializers.ListField(
        child=serializers.CharField(max_length=64, allow_blank=True),
        required=False,
        max_length=20,
        help_text=(
            "Emby tags written to the show; none hides it from Emby users "
            "limited to tagged items"
        ),
    )


class ChannelAggBucketSerializer(serializers.Serializer):
    """serialize channel agg bucket"""

    value = serializers.IntegerField()
    value_str = serializers.CharField(required=False)


class ChannelAggSerializer(serializers.Serializer):
    """serialize channel aggregation"""

    total_items = ChannelAggBucketSerializer()
    total_size = ChannelAggBucketSerializer()
    total_duration = ChannelAggBucketSerializer()


class ChannelNavSerializer(serializers.Serializer):
    """serialize channel navigation"""

    has_pending = serializers.BooleanField()
    has_ignored = serializers.BooleanField()
    has_playlists = serializers.BooleanField()
    has_videos = serializers.BooleanField()
    has_streams = serializers.BooleanField()
    has_shorts = serializers.BooleanField()


class ChannelSearchQuerySerializer(serializers.Serializer):
    """serialize query parameters for searching"""

    q = serializers.CharField()
