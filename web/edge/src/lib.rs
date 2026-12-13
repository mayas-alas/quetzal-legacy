// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors

use worker::*;

fn byte_range(value: &str, size: u64) -> Option<(u64, u64)> {
    let (first, last) = value.strip_prefix("bytes=")?.split_once('-')?;
    let end = size.checked_sub(1)?;
    if first.is_empty() {
        let length = last.parse::<u64>().ok()?.min(size);
        return (length > 0).then(|| (size - length, end));
    }
    let start = first.parse::<u64>().ok()?;
    let last = if last.is_empty() {
        end
    } else {
        last.parse::<u64>().ok()?.min(end)
    };
    (start <= last).then_some((start, last))
}

async fn asset(request: &Request, env: &Env, key: &str, mime: &str) -> Result<Response> {
    let bucket = env.bucket("IMAGES")?;
    let Some(metadata) = bucket.head(key).await? else {
        return Response::error("Recurso no disponible", 404);
    };
    let size = metadata.size();
    let etag = metadata.http_etag();
    let headers = Headers::new();
    headers.set("Content-Type", mime)?;
    headers.set("ETag", &etag)?;
    headers.set("Accept-Ranges", "bytes")?;
    headers.set("Cache-Control", "public, max-age=3600")?;

    if request.headers().get("If-None-Match")?.is_some_and(|tags| {
        tags.split(',').any(|tag| {
            let tag = tag.trim();
            tag == "*" || tag.trim_start_matches("W/") == etag
        })
    }) {
        return Ok(Response::empty()?.with_status(304).with_headers(headers));
    }
    if request.method() == Method::Head {
        headers.set("Content-Length", &size.to_string())?;
        return Ok(Response::empty()?.with_headers(headers));
    }

    let mut get = bucket.get(key);
    let mut status = 200;
    let mut length = size;
    let if_range = request.headers().get("If-Range")?;
    if let Some(value) = request.headers().get("Range")?
        && if_range.as_ref().is_none_or(|tag| tag == &etag)
    {
        let Some((start, end)) = byte_range(&value, size) else {
            headers.set("Content-Range", &format!("bytes */{size}"))?;
            return Ok(Response::empty()?.with_status(416).with_headers(headers));
        };
        length = end - start + 1;
        status = 206;
        headers.set("Content-Range", &format!("bytes {start}-{end}/{size}"))?;
        get = get.range(Range::OffsetWithLength {
            offset: start,
            length,
        });
    }
    let Some(object) = get.execute().await? else {
        return Response::error("Recurso no disponible", 404);
    };
    if object.http_etag() != etag {
        return Response::error("El recurso cambió; vuelve a solicitarlo", 503);
    }
    let body = object.body().ok_or("R2 no devolvió el contenido")?;
    headers.set("Content-Length", &length.to_string())?;
    Ok(Response::from_body(body.response_body()?)?
        .with_status(status)
        .with_headers(headers))
}

async fn derp_map(request: &Request) -> Result<Response> {
    let mut init = RequestInit::new();
    init.with_method(request.method());
    let headers = Headers::new();
    if let Some(mode) = request.headers().get("Tailcat-Mode")? {
        headers.set("Tailcat-Mode", &mode)?;
    }
    init.with_headers(headers);
    let upstream = Request::new_with_init("https://tailcat.dev/derpmap.json", &init)?;
    Fetch::Request(upstream).send().await
}

async fn route(request: Request, env: Env) -> Result<Response> {
    if !matches!(request.method(), Method::Get | Method::Head) {
        let mut response = Response::error("Método no permitido", 405)?;
        response.headers_mut().set("Allow", "GET, HEAD")?;
        return Ok(response);
    }
    match request.path().as_str() {
        "/" | "/vuelo" => {
            let url = request.url()?.join("/vuelo/")?;
            Response::redirect(url)
        }
        "/vuelo/images/debian.erofs" => {
            asset(
                &request,
                &env,
                "images/debian.erofs",
                "application/octet-stream",
            )
            .await
        }
        "/vuelo/runtime/transport.wasm" => {
            asset(&request, &env, "runtime/transport.wasm", "application/wasm").await
        }
        "/derpmap.json" => derp_map(&request).await,
        path if path.starts_with("/vuelo/") => {
            let mut url = request.url()?;
            url.set_path(&path["/vuelo".len()..]);
            env.assets("STATIC")?
                .fetch_request(Request::new_with_init(
                    url.as_str(),
                    RequestInit::new().with_method(request.method()),
                )?)
                .await
        }
        _ => Response::error("Recurso no encontrado", 404),
    }
}

#[event(fetch)]
async fn main(request: Request, env: Env, _: Context) -> Result<Response> {
    let map = request.path() == "/derpmap.json";
    let response = route(request, env).await?;
    // Fetched responses can have immutable headers. Copy headers but keep the
    // original streaming body; cloning the response would tee that body.
    let headers = Headers::new();
    for (name, value) in response.headers().entries() {
        headers.append(&name, &value)?;
    }
    if map {
        headers.append("Vary", "Tailcat-Mode")?;
    }
    for (name, value) in [
        ("Cross-Origin-Opener-Policy", "same-origin"),
        ("Cross-Origin-Embedder-Policy", "require-corp"),
        ("Cross-Origin-Resource-Policy", "same-origin"),
        ("X-Content-Type-Options", "nosniff"),
    ] {
        headers.set(name, value)?;
    }
    Ok(response.with_headers(headers))
}
