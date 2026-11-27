using System;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.JellyChat.Api;

/// <summary>
/// Keeps binder exception messages and attempted values out of JellyChat responses.
/// </summary>
[AttributeUsage(AttributeTargets.Class)]
public sealed class JellyChatSafeModelErrorsAttribute : ActionFilterAttribute, IAsyncResourceFilter
{
    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatSafeModelErrorsAttribute"/> class.
    /// </summary>
    public JellyChatSafeModelErrorsAttribute()
    {
        // Run before the automatic ApiController model state error response.
        Order = -3000;
    }

    /// <inheritdoc />
    public async Task OnResourceExecutionAsync(ResourceExecutingContext context, ResourceExecutionDelegate next)
    {
        var http = context.HttpContext;
        long? limit = http.GetEndpoint()?.Metadata.GetMetadata<IRequestSizeLimitMetadata>()?.MaxRequestBodySize;
        if (limit is long bytes && http.Request.ContentLength > bytes)
        {
            context.Result = new StatusCodeResult(StatusCodes.Status413PayloadTooLarge);
            return;
        }

        var result = await next().ConfigureAwait(false);
        if (result.Exception is BadHttpRequestException { StatusCode: StatusCodes.Status413PayloadTooLarge }
            && !http.Response.HasStarted)
        {
            // A streamed body can hit the request limit during JSON binding.
            result.ExceptionHandled = true;
            http.Response.StatusCode = StatusCodes.Status413PayloadTooLarge;
        }
    }

    /// <inheritdoc />
    public override void OnActionExecuting(ActionExecutingContext context)
    {
        if (!context.ModelState.IsValid)
        {
            context.Result = new BadRequestObjectResult("Invalid JellyChat request.");
        }
    }
}
