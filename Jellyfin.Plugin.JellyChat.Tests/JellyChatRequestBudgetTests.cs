using Jellyfin.Plugin.JellyChat.Infrastructure;

namespace Jellyfin.Plugin.JellyChat.Tests;

public sealed class JellyChatRequestBudgetTests
{
    [Fact]
    public void PollLimitsArePerSessionPerAccountAndReleaseOnDispose()
    {
        var budget = new JellyChatRequestBudget();
        var user = Guid.NewGuid();
        using var first = budget.TryBeginPoll(user, "first");
        using var second = budget.TryBeginPoll(user, "first");
        Assert.NotNull(first);
        Assert.NotNull(second);
        Assert.Null(budget.TryBeginPoll(user, "first"));

        var leases = Enumerable.Range(0, 6).Select(i => budget.TryBeginPoll(user, $"other-{i}")).ToArray();
        try
        {
            Assert.All(leases, lease => Assert.NotNull(lease));
            Assert.Null(budget.TryBeginPoll(user, "additional"));
            using var differentAccount = budget.TryBeginPoll(Guid.NewGuid(), "first");
            Assert.NotNull(differentAccount);

            first.Dispose();
            first.Dispose();
            using var replacement = budget.TryBeginPoll(user, "first");
            Assert.NotNull(replacement);
            Assert.Null(budget.TryBeginPoll(user, "first"));
        }
        finally
        {
            foreach (var lease in leases)
            {
                lease?.Dispose();
            }
        }
    }

    [Fact]
    public void EventBudgetsExpireAndAreSharedAcrossSessions()
    {
        var clock = new TestClock();
        var budget = new JellyChatRequestBudget(clock);
        var user = Guid.NewGuid();
        for (int i = 0; i < 60; i++)
        {
            Assert.True(budget.TryTakeEventRequest(user));
        }

        Assert.False(budget.TryTakeEventRequest(user));
        Assert.True(budget.TryTakeEventRequest(Guid.NewGuid()));
        clock.Now += TimeSpan.FromSeconds(10);
        Assert.True(budget.TryTakeEventRequest(user));
    }

    [Fact]
    public void PasswordConcurrencyAndAccountLimitsAreIndependent()
    {
        var budget = new JellyChatRequestBudget();
        var user = Guid.NewGuid();
        var leases = Enumerable.Range(0, 4).Select(_ => budget.TryBeginPassword(user)).ToArray();
        try
        {
            Assert.All(leases, lease => Assert.NotNull(lease));
            Assert.Null(budget.TryBeginPassword(Guid.NewGuid()));
        }
        finally
        {
            foreach (var lease in leases)
            {
                lease?.Dispose();
            }
        }

        for (int i = 0; i < 8; i++)
        {
            using var lease = budget.TryBeginPassword(user);
            Assert.NotNull(lease);
        }

        Assert.Null(budget.TryBeginPassword(user));
        using var other = budget.TryBeginPassword(Guid.NewGuid());
        Assert.NotNull(other);
    }

    private sealed class TestClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UnixEpoch;

        public override DateTimeOffset GetUtcNow() => Now;
    }
}
