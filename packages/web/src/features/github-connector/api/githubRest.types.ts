/* eslint-disable -- generated: the shape is openapi-typescript's, not ours */
/**
 * GitHub REST API 2026-03-10, the paths the GitHub Connector calls. Generated from GitHub's
 * own description by packages/server/scripts/generateGithubRestTypes.ts; do not edit by hand.
 * Regenerate: pnpm --filter server gen:github-types
 */
export interface paths {
    "/repos/{owner}/{repo}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get a repository
         * @description The `parent` and `source` objects are present when the repository is a fork. `parent` is the repository this repository was forked from, `source` is the ultimate source for the network.
         *
         *     > [!NOTE]
         *     > - In order to see the `security_and_analysis` block for a repository you must have admin permissions for the repository or be an owner or security manager for the organization that owns the repository. For more information, see "[Managing security managers in your organization](https://docs.github.com/organizations/managing-peoples-access-to-your-organization-with-roles/managing-security-managers-in-your-organization)."
         *     > - To view merge-related settings, you must have the `contents:read` and `contents:write` permissions.
         */
        get: operations["repos/get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{owner}/{repo}/compare/{basehead}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Compare two commits
         * @description Compares two commits against one another. You can compare refs (branches or tags) and commit SHAs in the same repository, or you can compare refs and commit SHAs that exist in different repositories within the same repository network, including fork branches. For more information about how to view a repository's network, see "[Understanding connections between repositories](https://docs.github.com/repositories/viewing-activity-and-data-for-your-repository/understanding-connections-between-repositories)."
         *
         *     This endpoint is equivalent to running the `git log BASE..HEAD` command, but it returns commits in a different order. The `git log BASE..HEAD` command returns commits in reverse chronological order, whereas the API returns commits in chronological order.
         *
         *     This endpoint supports the following custom media types. For more information, see "[Media types](https://docs.github.com/rest/using-the-rest-api/getting-started-with-the-rest-api#media-types)."
         *
         *     - **`application/vnd.github.diff`**: Returns the diff of the commit.
         *     - **`application/vnd.github.patch`**: Returns the patch of the commit. Diffs with binary data will have no `patch` property.
         *
         *     The API response includes details about the files that were changed between the two commits. This includes the status of the change (if a file was added, removed, modified, or renamed), and details of the change itself. For example, files with a `renamed` status have a `previous_filename` field showing the previous filename of the file, and files with a `modified` status have a `patch` field showing the changes made to the file.
         *
         *     When calling this endpoint without any paging parameter (`per_page` or `page`), the returned list is limited to 250 commits, and the last commit in the list is the most recent of the entire comparison.
         *
         *     **Working with large comparisons**
         *
         *     To process a response with a large number of commits, use a query parameter (`per_page` or `page`) to paginate the results. When using pagination:
         *
         *     - The list of changed files is only shown on the first page of results, and it includes up to 300 changed files for the entire comparison.
         *     - The results are returned in chronological order, but the last commit in the returned list may not be the most recent one in the entire set if there are more pages of results.
         *
         *     For more information on working with pagination, see "[Using pagination in the REST API](https://docs.github.com/rest/guides/using-pagination-in-the-rest-api)."
         *
         *     **Signature verification object**
         *
         *     The response will include a `verification` object that describes the result of verifying the commit's signature. The `verification` object includes the following fields:
         *
         *     | Name | Type | Description |
         *     | ---- | ---- | ----------- |
         *     | `verified` | `boolean` | Indicates whether GitHub considers the signature in this commit to be verified. |
         *     | `reason` | `string` | The reason for verified value. Possible values and their meanings are enumerated in table below. |
         *     | `signature` | `string` | The signature that was extracted from the commit. |
         *     | `payload` | `string` | The value that was signed. |
         *     | `verified_at` | `string` | The date the signature was verified by GitHub. |
         *
         *     These are the possible values for `reason` in the `verification` object:
         *
         *     | Value | Description |
         *     | ----- | ----------- |
         *     | `expired_key` | The key that made the signature is expired. |
         *     | `not_signing_key` | The "signing" flag is not among the usage flags in the GPG key that made the signature. |
         *     | `gpgverify_error` | There was an error communicating with the signature verification service. |
         *     | `gpgverify_unavailable` | The signature verification service is currently unavailable. |
         *     | `unsigned` | The object does not include a signature. |
         *     | `unknown_signature_type` | A non-PGP signature was found in the commit. |
         *     | `no_user` | No user was associated with the `committer` email address in the commit. |
         *     | `unverified_email` | The `committer` email address in the commit was associated with a user, but the email address is not verified on their account. |
         *     | `bad_email` | The `committer` email address in the commit is not included in the identities of the PGP key that made the signature. |
         *     | `unknown_key` | The key that made the signature has not been registered with any user's account. |
         *     | `malformed_signature` | There was an error parsing the signature. |
         *     | `invalid` | The signature could not be cryptographically verified using the key whose key-id was found in the signature. |
         *     | `valid` | None of the above errors applied, so the signature is considered to be verified. |
         */
        get: operations["repos/compare-commits"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{owner}/{repo}/issues": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List repository issues
         * @description List issues in a repository. Only open issues will be listed.
         *
         *     > [!NOTE]
         *     > GitHub's REST API considers every pull request an issue, but not every issue is a pull request. For this reason, "Issues" endpoints may return both issues and pull requests in the response. You can identify pull requests by the `pull_request` key. Be aware that the `id` of a pull request returned from "Issues" endpoints will be an _issue id_. To find out the pull request id, use the "[List pull requests](https://docs.github.com/rest/pulls/pulls#list-pull-requests)" endpoint.
         *
         *     This endpoint supports the following custom media types. For more information, see "[Media types](https://docs.github.com/rest/using-the-rest-api/getting-started-with-the-rest-api#media-types)."
         *
         *     - **`application/vnd.github.raw+json`**: Returns the raw markdown body. Response will include `body`. This is the default if you do not pass any specific media type.
         *     - **`application/vnd.github.text+json`**: Returns a text only representation of the markdown body. Response will include `body_text`.
         *     - **`application/vnd.github.html+json`**: Returns HTML rendered from the body's markdown. Response will include `body_html`.
         *     - **`application/vnd.github.full+json`**: Returns raw, text, and HTML representations. Response will include `body`, `body_text`, and `body_html`.
         */
        get: operations["issues/list-for-repo"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{owner}/{repo}/issues/comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List issue comments for a repository
         * @description You can use the REST API to list comments on issues and pull requests for a repository. Every pull request is an issue, but not every issue is a pull request.
         *
         *     By default, issue comments are ordered by ascending ID.
         *
         *     This endpoint supports the following custom media types. For more information, see "[Media types](https://docs.github.com/rest/using-the-rest-api/getting-started-with-the-rest-api#media-types)."
         *
         *     - **`application/vnd.github.raw+json`**: Returns the raw markdown body. Response will include `body`. This is the default if you do not pass any specific media type.
         *     - **`application/vnd.github.text+json`**: Returns a text only representation of the markdown body. Response will include `body_text`.
         *     - **`application/vnd.github.html+json`**: Returns HTML rendered from the body's markdown. Response will include `body_html`.
         *     - **`application/vnd.github.full+json`**: Returns raw, text, and HTML representations. Response will include `body`, `body_text`, and `body_html`.
         */
        get: operations["issues/list-comments-for-repo"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{owner}/{repo}/pulls": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List pull requests
         * @description Lists pull requests in a specified repository.
         *
         *     Draft pull requests are available in public repositories with GitHub
         *     Free and GitHub Free for organizations, GitHub Pro, and legacy per-repository billing
         *     plans, and in public and private repositories with GitHub Team and GitHub Enterprise
         *     Cloud. For more information, see [GitHub's products](https://docs.github.com/github/getting-started-with-github/githubs-products)
         *     in the GitHub Help documentation.
         *
         *     This endpoint supports the following custom media types. For more information, see "[Media types](https://docs.github.com/rest/using-the-rest-api/getting-started-with-the-rest-api#media-types)."
         *
         *     - **`application/vnd.github.raw+json`**: Returns the raw markdown body. Response will include `body`. This is the default if you do not pass any specific media type.
         *     - **`application/vnd.github.text+json`**: Returns a text only representation of the markdown body. Response will include `body_text`.
         *     - **`application/vnd.github.html+json`**: Returns HTML rendered from the body's markdown. Response will include `body_html`.
         *     - **`application/vnd.github.full+json`**: Returns raw, text, and HTML representations. Response will include `body`, `body_text`, and `body_html`.
         */
        get: operations["pulls/list"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{owner}/{repo}/pulls/{pull_number}/commits": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List commits on a pull request
         * @description Lists a maximum of 250 commits for a pull request. To receive a complete
         *     commit list for pull requests with more than 250 commits, use the [List commits](https://docs.github.com/rest/commits/commits#list-commits)
         *     endpoint.
         *
         *     This endpoint supports the following custom media types. For more information, see "[Media types](https://docs.github.com/rest/using-the-rest-api/getting-started-with-the-rest-api#media-types)."
         *
         *     - **`application/vnd.github.raw+json`**: Returns the raw markdown body. Response will include `body`. This is the default if you do not pass any specific media type.
         *     - **`application/vnd.github.text+json`**: Returns a text only representation of the markdown body. Response will include `body_text`.
         *     - **`application/vnd.github.html+json`**: Returns HTML rendered from the body's markdown. Response will include `body_html`.
         *     - **`application/vnd.github.full+json`**: Returns raw, text, and HTML representations. Response will include `body`, `body_text`, and `body_html`.
         */
        get: operations["pulls/list-commits"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{owner}/{repo}/releases": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List releases
         * @description This returns a list of releases, which does not include regular Git tags that have not been associated with a release. To get a list of Git tags, use the [Repository Tags API](https://docs.github.com/rest/repos/repos#list-repository-tags).
         *
         *     Information about published releases are available to everyone. Only users with push access will receive listings for draft releases.
         */
        get: operations["repos/list-releases"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/user": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the authenticated user
         * @description OAuth app tokens and personal access tokens (classic) need the `read:user` scope, or the broader `user` scope, for this endpoint to return the private user response. The private user response includes additional fields such as `private_gists`, `total_private_repos`, `owned_private_repos`, `disk_usage`, `collaborators`, and `two_factor_authentication`. Tokens without these scopes receive the public user response.
         *
         *     The private and public user response types are unrelated to the [private profile](https://docs.github.com/account-and-profile/concepts/personal-profile#private-profiles) setting. A token without scopes still authenticates as the token's owner, so values subject to private profile visibility, such as `followers` and `following`, may differ from an unauthenticated response.
         */
        get: operations["users/get-authenticated"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/user/installations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List app installations accessible to the user access token
         * @description Lists installations of your GitHub App that the authenticated user has explicit permission (`:read`, `:write`, or `:admin`) to access.
         *
         *     The authenticated user has explicit permission to access repositories they own, repositories where they are a collaborator, and repositories that they can access through an organization membership.
         *
         *     You can find the permissions for the installation under the `permissions` key.
         */
        get: operations["apps/list-installations-for-authenticated-user"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/user/installations/{installation_id}/repositories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List repositories accessible to the user access token
         * @description List repositories that the authenticated user has explicit permission (`:read`, `:write`, or `:admin`) to access for an installation.
         *
         *     The authenticated user has explicit permission to access repositories they own, repositories where they are a collaborator, and repositories that they can access through an organization membership.
         *
         *     The access the user has to each repository is included in the hash under the `permissions` key.
         */
        get: operations["apps/list-installation-repos-for-authenticated-user"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /**
         * App Permissions
         * @description The permissions granted to the fine-grained access token.
         * @example {
         *       "contents": "read",
         *       "deployments": "write",
         *       "issues": "read",
         *       "single_file": "read"
         *     }
         */
        "app-permissions": {
            /**
             * @description The level of permission to grant the access token for GitHub Actions workflows, workflow runs, and artifacts.
             * @enum {string}
             */
            actions?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for repository creation, deletion, settings, teams, and collaborators creation.
             * @enum {string}
             */
            administration?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to create and retrieve build artifact metadata records.
             * @enum {string}
             */
            artifact_metadata?: "read" | "write";
            /**
             * @description The level of permission to create and retrieve the access token for repository attestations.
             * @enum {string}
             */
            attestations?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for checks on code.
             * @enum {string}
             */
            checks?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view and manage code quality data.
             * @enum {string}
             */
            code_quality?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to create, edit, delete, and list Codespaces.
             * @enum {string}
             */
            codespaces?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for repository contents, commits, branches, downloads, releases, and merges.
             * @enum {string}
             */
            contents?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view and edit custom properties for an organization, when allowed by the property.
             * @enum {string}
             */
            custom_properties_for_organizations?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage Dependabot secrets.
             * @enum {string}
             */
            dependabot_secrets?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for deployments and deployment statuses.
             * @enum {string}
             */
            deployments?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for discussions and related comments and labels.
             * @enum {string}
             */
            discussions?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage the email addresses belonging to a user.
             * @enum {string}
             */
            email_addresses?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for organization custom properties management at the enterprise level.
             * @enum {string}
             */
            enterprise_custom_properties_for_organizations?: "read" | "write" | "admin";
            /**
             * @description The level of permission to grant the access token for managing repository environments.
             * @enum {string}
             */
            environments?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage the followers belonging to a user.
             * @enum {string}
             */
            followers?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage git SSH keys.
             * @enum {string}
             */
            git_ssh_keys?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view and manage GPG keys belonging to a user.
             * @enum {string}
             */
            gpg_keys?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view and manage interaction limits on a repository.
             * @enum {string}
             */
            interaction_limits?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for issues and related comments, assignees, labels, and milestones.
             * @enum {string}
             */
            issues?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for organization teams and members.
             * @enum {string}
             */
            members?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage the merge queues for a repository.
             * @enum {string}
             */
            merge_queues?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to search repositories, list collaborators, and access repository metadata.
             * @enum {string}
             */
            metadata?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage access to an organization.
             * @enum {string}
             */
            organization_administration?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view and manage announcement banners for an organization.
             * @enum {string}
             */
            organization_announcement_banners?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view and manage Copilot cloud agent settings for an organization.
             * @enum {string}
             */
            organization_copilot_agent_settings?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for managing access to GitHub Copilot for members of an organization with a Copilot Business subscription. This property is in public preview and is subject to change.
             * @enum {string}
             */
            organization_copilot_seat_management?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for custom organization roles management.
             * @enum {string}
             */
            organization_custom_org_roles?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for repository custom properties management at the organization level.
             * @enum {string}
             */
            organization_custom_properties?: "read" | "write" | "admin";
            /**
             * @description The level of permission to grant the access token for custom repository roles management.
             * @enum {string}
             */
            organization_custom_roles?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view events triggered by an activity in an organization.
             * @enum {string}
             */
            organization_events?: "read";
            /**
             * @description The level of permission to grant the access token for managing external custom properties for repositories in an organization.
             * @enum {string}
             */
            organization_external_properties_for_repos?: "read" | "write" | "admin";
            /**
             * @description The level of permission to grant the access token to manage the post-receive hooks for an organization.
             * @enum {string}
             */
            organization_hooks?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for organization packages published to GitHub Packages.
             * @enum {string}
             */
            organization_packages?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for viewing and managing fine-grained personal access tokens that have been approved by an organization.
             * @enum {string}
             */
            organization_personal_access_token_requests?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for viewing and managing fine-grained personal access token requests to an organization.
             * @enum {string}
             */
            organization_personal_access_tokens?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for viewing an organization's plan.
             * @enum {string}
             */
            organization_plan?: "read";
            /**
             * @description The level of permission to grant the access token to manage organization projects and projects public preview (where available).
             * @enum {string}
             */
            organization_projects?: "read" | "write" | "admin";
            /**
             * @description The level of permission to grant the access token to manage organization secrets.
             * @enum {string}
             */
            organization_secrets?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view and manage GitHub Actions self-hosted runners available to an organization.
             * @enum {string}
             */
            organization_self_hosted_runners?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view and manage users blocked by the organization.
             * @enum {string}
             */
            organization_user_blocking?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for packages published to GitHub Packages.
             * @enum {string}
             */
            packages?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to retrieve Pages statuses, configuration, and builds, as well as create new builds.
             * @enum {string}
             */
            pages?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage the profile settings belonging to a user.
             * @enum {string}
             */
            profile?: "write";
            /**
             * @description The level of permission to grant the access token for pull requests and related comments, assignees, labels, milestones, and merges.
             * @enum {string}
             */
            pull_requests?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view and edit custom properties for a repository, when allowed by the property.
             * @enum {string}
             */
            repository_custom_properties?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage the post-receive hooks for a repository.
             * @enum {string}
             */
            repository_hooks?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage repository projects, columns, and cards.
             * @enum {string}
             */
            repository_projects?: "read" | "write" | "admin";
            /**
             * @description The level of permission to grant the access token to view and manage secret scanning alerts.
             * @enum {string}
             */
            secret_scanning_alerts?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage repository secrets.
             * @enum {string}
             */
            secrets?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to view and manage security events like code scanning alerts.
             * @enum {string}
             */
            security_events?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage just a single file.
             * @enum {string}
             */
            single_file?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to list and manage repositories a user is starring.
             * @enum {string}
             */
            starring?: "read" | "write";
            /**
             * @description The level of permission to grant the access token for commit statuses.
             * @enum {string}
             */
            statuses?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to manage Dependabot alerts.
             * @enum {string}
             */
            vulnerability_alerts?: "read" | "write";
            /**
             * @description The level of permission to grant the access token to update GitHub Actions workflow files.
             * @enum {string}
             */
            workflows?: "write";
        };
        /**
         * author_association
         * @description How the author is associated with the repository.
         * @example OWNER
         * @enum {string}
         */
        "author-association": "COLLABORATOR" | "CONTRIBUTOR" | "FIRST_TIMER" | "FIRST_TIME_CONTRIBUTOR" | "MANNEQUIN" | "MEMBER" | "NONE" | "OWNER";
        /**
         * Auto merge
         * @description The status of auto merging a pull request.
         */
        "auto-merge": {
            /** @description Commit message for the merge commit. */
            commit_message: string;
            /** @description Title for the merge commit message. */
            commit_title: string;
            enabled_by: components["schemas"]["simple-user"];
            /**
             * @description The merge method to use.
             * @enum {string}
             */
            merge_method: "merge" | "squash" | "rebase";
        } | null;
        /**
         * Basic Error
         * @description Basic Error
         */
        "basic-error": {
            documentation_url?: string;
            message?: string;
            status?: string;
            url?: string;
        };
        /**
         * Code Of Conduct Simple
         * @description Code of Conduct Simple
         */
        "code-of-conduct-simple": {
            /**
             * Format: uri
             * @example https://github.com/github/docs/blob/main/CODE_OF_CONDUCT.md
             */
            html_url: string | null;
            /** @example citizen_code_of_conduct */
            key: string;
            /** @example Citizen Code of Conduct */
            name: string;
            /**
             * Format: uri
             * @example https://api.github.com/repos/github/docs/community/code_of_conduct
             */
            url: string;
        };
        /**
         * Commit
         * @description Commit
         */
        commit: {
            author: (components["schemas"]["simple-user"] | components["schemas"]["empty-object"]) | null;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/commits/6dcb09b5b57875f334f61aebed695e2e4193db5e/comments
             */
            comments_url: string;
            commit: {
                author: components["schemas"]["nullable-git-user"];
                /** @example 0 */
                comment_count: number;
                committer: components["schemas"]["nullable-git-user"];
                /** @example Fix all the bugs */
                message: string;
                tree: {
                    /** @example 827efc6d56897b048c772eb4087f854f46256132 */
                    sha: string;
                    /**
                     * Format: uri
                     * @example https://api.github.com/repos/octocat/Hello-World/tree/827efc6d56897b048c772eb4087f854f46256132
                     */
                    url: string;
                };
                /**
                 * Format: uri
                 * @example https://api.github.com/repos/octocat/Hello-World/commits/6dcb09b5b57875f334f61aebed695e2e4193db5e
                 */
                url: string;
                verification?: components["schemas"]["verification"];
            };
            committer: (components["schemas"]["simple-user"] | components["schemas"]["empty-object"]) | null;
            files?: components["schemas"]["diff-entry"][];
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/commit/6dcb09b5b57875f334f61aebed695e2e4193db5e
             */
            html_url: string;
            /** @example MDY6Q29tbWl0NmRjYjA5YjViNTc4NzVmMzM0ZjYxYWViZWQ2OTVlMmU0MTkzZGI1ZQ== */
            node_id: string;
            parents: {
                /**
                 * Format: uri
                 * @example https://github.com/octocat/Hello-World/commit/7638417db6d59f3c431d3e1f261cc637155684cd
                 */
                html_url?: string;
                /** @example 7638417db6d59f3c431d3e1f261cc637155684cd */
                sha: string;
                /**
                 * Format: uri
                 * @example https://api.github.com/repos/octocat/Hello-World/commits/7638417db6d59f3c431d3e1f261cc637155684cd
                 */
                url: string;
            }[];
            /** @example 6dcb09b5b57875f334f61aebed695e2e4193db5e */
            sha: string;
            stats?: {
                additions?: number;
                deletions?: number;
                total?: number;
            };
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/commits/6dcb09b5b57875f334f61aebed695e2e4193db5e
             */
            url: string;
        };
        /**
         * Commit Comparison
         * @description Commit Comparison
         */
        "commit-comparison": {
            /** @example 4 */
            ahead_by: number;
            base_commit: components["schemas"]["commit"];
            /** @example 5 */
            behind_by: number;
            commits: components["schemas"]["commit"][];
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/compare/master...topic.diff
             */
            diff_url: string;
            files?: components["schemas"]["diff-entry"][];
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/compare/master...topic
             */
            html_url: string;
            merge_base_commit: components["schemas"]["commit"];
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/compare/master...topic.patch
             */
            patch_url: string;
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/compare/octocat:bbcd538c8e72b8c175046e27cc8f907076331401...octocat:0328041d1152db8ae77652d1618a02e57f745f17
             */
            permalink_url: string;
            /**
             * @example ahead
             * @enum {string}
             */
            status: "diverged" | "ahead" | "behind" | "identical";
            /** @example 6 */
            total_commits: number;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/compare/master...topic
             */
            url: string;
        };
        /**
         * Diff Entry
         * @description Diff Entry
         */
        "diff-entry": {
            /** @example 103 */
            additions: number;
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/blob/6dcb09b5b57875f334f61aebed695e2e4193db5e/file1.txt
             */
            blob_url: string;
            /** @example 124 */
            changes: number;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/contents/file1.txt?ref=6dcb09b5b57875f334f61aebed695e2e4193db5e
             */
            contents_url: string;
            /** @example 21 */
            deletions: number;
            /** @example file1.txt */
            filename: string;
            /** @example @@ -132,7 +132,7 @@ module Test @@ -1000,7 +1000,7 @@ module Test */
            patch?: string;
            /** @example file.txt */
            previous_filename?: string;
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/raw/6dcb09b5b57875f334f61aebed695e2e4193db5e/file1.txt
             */
            raw_url: string;
            /** @example bbcd538c8e72b8c175046e27cc8f907076331401 */
            sha: string | null;
            /**
             * @example added
             * @enum {string}
             */
            status: "added" | "removed" | "modified" | "renamed" | "copied" | "changed" | "unchanged";
        };
        /**
         * Empty Object
         * @description An object without any properties.
         */
        "empty-object": Record<string, never>;
        /**
         * Enterprise
         * @description An enterprise on GitHub.
         */
        enterprise: {
            /** Format: uri */
            avatar_url: string;
            /**
             * Format: date-time
             * @example 2019-01-26T19:01:12Z
             */
            created_at: string | null;
            /** @description A short description of the enterprise. */
            description?: string | null;
            /**
             * Format: uri
             * @example https://github.com/enterprises/octo-business
             */
            html_url: string;
            /**
             * @description Unique identifier of the enterprise
             * @example 42
             */
            id: number;
            /**
             * @description The name of the enterprise.
             * @example Octo Business
             */
            name: string;
            /** @example MDEwOlJlcG9zaXRvcnkxMjk2MjY5 */
            node_id: string;
            /**
             * @description The slug url identifier for the enterprise.
             * @example octo-business
             */
            slug: string;
            /**
             * Format: date-time
             * @example 2019-01-26T19:14:43Z
             */
            updated_at: string | null;
            /**
             * Format: uri
             * @description The enterprise's website URL.
             */
            website_url?: string | null;
        };
        /**
         * Full Repository
         * @description Full Repository
         */
        "full-repository": {
            /** @example false */
            allow_auto_merge?: boolean;
            /** @example true */
            allow_forking?: boolean;
            /** @example true */
            allow_merge_commit?: boolean;
            /** @example true */
            allow_rebase_merge?: boolean;
            /** @example true */
            allow_squash_merge?: boolean;
            /** @example true */
            allow_update_branch?: boolean;
            /**
             * @description Whether anonymous git access is allowed.
             * @default true
             */
            anonymous_access_enabled: boolean;
            /** @example http://api.github.com/repos/octocat/Hello-World/{archive_format}{/ref} */
            archive_url: string;
            archived: boolean;
            /** @example http://api.github.com/repos/octocat/Hello-World/assignees{/user} */
            assignees_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/blobs{/sha} */
            blobs_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/branches{/branch} */
            branches_url: string;
            /** @example https://github.com/octocat/Hello-World.git */
            clone_url: string;
            code_of_conduct?: components["schemas"]["code-of-conduct-simple"];
            /** @example http://api.github.com/repos/octocat/Hello-World/collaborators{/collaborator} */
            collaborators_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/comments{/number} */
            comments_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/commits{/sha} */
            commits_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/compare/{base}...{head} */
            compare_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/contents/{+path} */
            contents_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/contributors
             */
            contributors_url: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:01:12Z
             */
            created_at: string;
            /** @description The custom properties that were defined for the repository. The keys are the custom property names, and the values are the corresponding custom property values. */
            custom_properties?: {
                [key: string]: unknown;
            };
            /** @example master */
            default_branch: string;
            /** @example false */
            delete_branch_on_merge?: boolean;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/deployments
             */
            deployments_url: string;
            /** @example This your first repo! */
            description: string | null;
            /** @description Returns whether or not this repository disabled. */
            disabled: boolean;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/downloads
             */
            downloads_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/events
             */
            events_url: string;
            fork: boolean;
            forks: number;
            /** @example 9 */
            forks_count: number;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/forks
             */
            forks_url: string;
            /** @example octocat/Hello-World */
            full_name: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/commits{/sha} */
            git_commits_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/refs{/sha} */
            git_refs_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/tags{/sha} */
            git_tags_url: string;
            /** @example git:github.com/octocat/Hello-World.git */
            git_url: string;
            /** @example true */
            has_discussions: boolean;
            /** @example true */
            has_issues: boolean;
            has_pages: boolean;
            /** @example true */
            has_projects: boolean;
            /** @example true */
            has_pull_requests?: boolean;
            /** @example true */
            has_wiki: boolean;
            /**
             * Format: uri
             * @example https://github.com
             */
            homepage: string | null;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/hooks
             */
            hooks_url: string;
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World
             */
            html_url: string;
            /**
             * Format: int64
             * @example 1296269
             */
            id: number;
            /** @example true */
            is_template?: boolean;
            /** @example http://api.github.com/repos/octocat/Hello-World/issues/comments{/number} */
            issue_comment_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/issues/events{/number} */
            issue_events_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/issues{/number} */
            issues_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/keys{/key_id} */
            keys_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/labels{/name} */
            labels_url: string;
            language: string | null;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/languages
             */
            languages_url: string;
            license: components["schemas"]["nullable-license-simple"];
            master_branch?: string;
            /**
             * @description The default value for a merge commit message.
             *
             *     - `PR_TITLE` - default to the pull request's title.
             *     - `PR_BODY` - default to the pull request's body.
             *     - `BLANK` - default to a blank commit message.
             * @example PR_BODY
             * @enum {string}
             */
            merge_commit_message?: "PR_BODY" | "PR_TITLE" | "BLANK";
            /**
             * @description The default value for a merge commit title.
             *
             *       - `PR_TITLE` - default to the pull request's title.
             *       - `MERGE_MESSAGE` - default to the classic title for a merge message (e.g., Merge pull request #123 from branch-name).
             * @example PR_TITLE
             * @enum {string}
             */
            merge_commit_title?: "PR_TITLE" | "MERGE_MESSAGE";
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/merges
             */
            merges_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/milestones{/number} */
            milestones_url: string;
            /**
             * Format: uri
             * @example git:git.example.com/octocat/Hello-World
             */
            mirror_url: string | null;
            /** @example Hello-World */
            name: string;
            /** @example 0 */
            network_count: number;
            /** @example MDEwOlJlcG9zaXRvcnkxMjk2MjY5 */
            node_id: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/notifications{?since,all,participating} */
            notifications_url: string;
            open_issues: number;
            /** @example 0 */
            open_issues_count: number;
            organization?: components["schemas"]["nullable-simple-user"];
            owner: components["schemas"]["simple-user"];
            parent?: components["schemas"]["repository"];
            permissions?: {
                admin: boolean;
                maintain?: boolean;
                pull: boolean;
                push: boolean;
                triage?: boolean;
            };
            private: boolean;
            /**
             * @description The policy controlling who can create pull requests: all or collaborators_only.
             * @example all
             * @enum {string}
             */
            pull_request_creation_policy?: "all" | "collaborators_only";
            /** @example http://api.github.com/repos/octocat/Hello-World/pulls{/number} */
            pulls_url: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:06:43Z
             */
            pushed_at: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/releases{/id} */
            releases_url: string;
            security_and_analysis?: components["schemas"]["security-and-analysis"];
            /**
             * @description The size of the repository, in kilobytes. Size is calculated hourly. When a repository is initially created, the size is 0.
             * @example 108
             */
            size: number;
            source?: components["schemas"]["repository"];
            /**
             * @description The default value for a squash merge commit message:
             *
             *     - `PR_BODY` - default to the pull request's body.
             *     - `COMMIT_MESSAGES` - default to the branch's commit messages.
             *     - `BLANK` - default to a blank commit message.
             * @example PR_BODY
             * @enum {string}
             */
            squash_merge_commit_message?: "PR_BODY" | "COMMIT_MESSAGES" | "BLANK";
            /**
             * @description The default value for a squash merge commit title:
             *
             *     - `PR_TITLE` - default to the pull request's title.
             *     - `COMMIT_OR_PR_TITLE` - default to the commit's title (if only one commit) or the pull request's title (when more than one commit).
             * @example PR_TITLE
             * @enum {string}
             */
            squash_merge_commit_title?: "PR_TITLE" | "COMMIT_OR_PR_TITLE";
            /** @example git@github.com:octocat/Hello-World.git */
            ssh_url: string;
            /** @example 80 */
            stargazers_count: number;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/stargazers
             */
            stargazers_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/statuses/{sha} */
            statuses_url: string;
            /** @example 42 */
            subscribers_count: number;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/subscribers
             */
            subscribers_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/subscription
             */
            subscription_url: string;
            /**
             * Format: uri
             * @example https://svn.github.com/octocat/Hello-World
             */
            svn_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/tags
             */
            tags_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/teams
             */
            teams_url: string;
            temp_clone_token?: string | null;
            template_repository?: components["schemas"]["nullable-repository"];
            /**
             * @example [
             *       "octocat",
             *       "atom",
             *       "electron",
             *       "API"
             *     ]
             */
            topics?: string[];
            /** @example http://api.github.com/repos/octocat/Hello-World/git/trees{/sha} */
            trees_url: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:14:43Z
             */
            updated_at: string;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World
             */
            url: string;
            /**
             * @description The repository visibility: public, private, or internal.
             * @example public
             */
            visibility?: string;
            watchers: number;
            /** @example 80 */
            watchers_count: number;
            /** @example false */
            web_commit_signoff_required?: boolean;
        };
        /**
         * Installation
         * @description Installation
         */
        installation: {
            /**
             * Format: uri
             * @example https://api.github.com/app/installations/1/access_tokens
             */
            access_tokens_url: string;
            account: (components["schemas"]["simple-user"] | components["schemas"]["enterprise"]) | null;
            /** @example 1 */
            app_id: number;
            /** @example github-actions */
            app_slug: string;
            /** @example Iv1.ab1112223334445c */
            client_id?: string;
            /** @example "test_13f1e99741e3e004@d7e1eb0bc0a1ba12.com" */
            contact_email?: string | null;
            /** Format: date-time */
            created_at: string;
            events: string[];
            /** @example true */
            has_multiple_single_files?: boolean;
            /**
             * Format: uri
             * @example https://github.com/organizations/github/settings/installations/1
             */
            html_url: string;
            /**
             * @description The ID of the installation.
             * @example 1
             */
            id: number;
            permissions: components["schemas"]["app-permissions"];
            /**
             * Format: uri
             * @example https://api.github.com/installation/repositories
             */
            repositories_url: string;
            /**
             * @description Describe whether all repositories have been selected or there's a selection involved
             * @enum {string}
             */
            repository_selection: "all" | "selected";
            /** @example config.yaml */
            single_file_name: string | null;
            /**
             * @example [
             *       "config.yml",
             *       ".github/issue_TEMPLATE.md"
             *     ]
             */
            single_file_paths?: string[];
            /** Format: date-time */
            suspended_at: string | null;
            suspended_by: components["schemas"]["nullable-simple-user"];
            /** @description The ID of the user or organization this token is being scoped to. */
            target_id: number;
            /** @example Organization */
            target_type: string;
            /** Format: date-time */
            updated_at: string;
        };
        /**
         * Issue
         * @description Issues are a great way to keep track of tasks, enhancements, and bugs for your projects.
         */
        issue: {
            active_lock_reason?: string | null;
            assignees?: components["schemas"]["simple-user"][];
            author_association?: components["schemas"]["author-association"];
            /**
             * @description Contents of the issue
             * @example It looks like the new widget form is broken on Safari. When I try and create the widget, Safari crashes. This is reproducible on 10.8, but not 10.9. Maybe a browser bug?
             */
            body?: string | null;
            body_html?: string;
            body_text?: string;
            /** Format: date-time */
            closed_at: string | null;
            closed_by?: components["schemas"]["nullable-simple-user"];
            comments: number;
            /** Format: uri */
            comments_url: string;
            /** Format: date-time */
            created_at: string;
            draft?: boolean;
            /** Format: uri */
            events_url: string;
            /** Format: uri */
            html_url: string;
            /** Format: int64 */
            id: number;
            issue_dependencies_summary?: components["schemas"]["issue-dependencies-summary"];
            issue_field_values?: components["schemas"]["issue-field-value"][];
            /**
             * @description Labels to associate with this issue; pass one or more label names to replace the set of labels on this issue; send an empty array to clear all labels from the issue; note that the labels are silently dropped for users without push access to the repository
             * @example [
             *       "bug",
             *       "registration"
             *     ]
             */
            labels: (string | {
                /** @description The user who archived the label, or `null` if it has not been archived. */
                archived_by?: components["schemas"]["simple-user"] | null;
                color?: string | null;
                default?: boolean;
                description?: string | null;
                /** Format: int64 */
                id?: number;
                name?: string;
                node_id?: string;
                /** Format: uri */
                url?: string;
            })[];
            labels_url: string;
            locked: boolean;
            milestone: components["schemas"]["nullable-milestone"];
            node_id: string;
            /**
             * @description Number uniquely identifying the issue within its repository
             * @example 42
             */
            number: number;
            /**
             * Format: uri
             * @description URL to get the parent issue of this issue, if it is a sub-issue
             */
            parent_issue_url?: string | null;
            performed_via_github_app?: components["schemas"]["nullable-integration"];
            pinned_comment?: components["schemas"]["nullable-issue-comment"];
            pull_request?: {
                /** Format: uri */
                diff_url: string;
                /** Format: uri */
                html_url: string;
                /** Format: date-time */
                merged_at?: string;
                /** Format: uri */
                patch_url: string;
                /** Format: uri */
                url: string;
            };
            reactions?: components["schemas"]["reaction-rollup"];
            repository?: components["schemas"]["repository"];
            /** Format: uri */
            repository_url: string;
            /**
             * @description State of the issue; either 'open' or 'closed'
             * @example open
             */
            state: string;
            /**
             * @description The reason for the current state
             * @example not_planned
             * @enum {string|null}
             */
            state_reason?: "completed" | "reopened" | "not_planned" | "duplicate" | null;
            sub_issues_summary?: components["schemas"]["sub-issues-summary"];
            /** Format: uri */
            timeline_url?: string;
            /**
             * @description Title of the issue
             * @example Widget creation fails in Safari on OS X 10.8
             */
            title: string;
            type?: components["schemas"]["issue-type"];
            /** Format: date-time */
            updated_at: string;
            /**
             * Format: uri
             * @description URL for the issue
             * @example https://api.github.com/repositories/42/issues/1
             */
            url: string;
            user: components["schemas"]["nullable-simple-user"];
        };
        /**
         * Issue Comment
         * @description Comments provide a way for people to collaborate on an issue.
         */
        "issue-comment": {
            author_association?: components["schemas"]["author-association"];
            /**
             * @description Contents of the issue comment
             * @example What version of Safari were you using when you observed this bug?
             */
            body?: string;
            body_html?: string;
            body_text?: string;
            /**
             * Format: date-time
             * @example 2011-04-14T16:00:49Z
             */
            created_at: string;
            /** Format: uri */
            html_url: string;
            /**
             * Format: int64
             * @description Unique identifier of the issue comment
             * @example 42
             */
            id: number;
            /** Format: uri */
            issue_url: string;
            minimized?: components["schemas"]["nullable-issue-comment-minimized"];
            node_id: string;
            performed_via_github_app?: components["schemas"]["nullable-integration"];
            pin?: components["schemas"]["nullable-pinned-issue-comment"];
            reactions?: components["schemas"]["reaction-rollup"];
            /**
             * Format: date-time
             * @example 2011-04-14T16:00:49Z
             */
            updated_at: string;
            /**
             * Format: uri
             * @description URL for the issue comment
             * @example https://api.github.com/repositories/42/issues/comments/1
             */
            url: string;
            user: components["schemas"]["nullable-simple-user"];
        };
        /** Issue Dependencies Summary */
        "issue-dependencies-summary": {
            blocked_by: number;
            blocking: number;
            total_blocked_by: number;
            total_blocking: number;
        };
        /**
         * Issue Field Value
         * @description A value assigned to an issue field
         */
        "issue-field-value": {
            /**
             * @description The data type of the issue field
             * @example text
             * @enum {string}
             */
            data_type: "text" | "single_select" | "multi_select" | "number" | "date";
            /**
             * Format: int64
             * @description Unique identifier for the issue field.
             * @example 1
             */
            issue_field_id: number;
            /**
             * @description The human-readable name of the issue field.
             * @example Priority
             */
            issue_field_name?: string;
            /** @description Details about the selected options */
            multi_select_options?: {
                /**
                 * @description The color of the option
                 * @example red
                 */
                color: string;
                /**
                 * Format: int64
                 * @description Unique identifier for the option.
                 * @example 1
                 */
                id: number;
                /**
                 * @description The name of the option
                 * @example High
                 */
                name: string;
            }[] | null;
            /** @example IFT_GDKND */
            node_id: string;
            /** @description Details about the selected option (only present for single_select fields) */
            single_select_option?: {
                /**
                 * @description The color of the option
                 * @example red
                 */
                color: string;
                /**
                 * Format: int64
                 * @description Unique identifier for the option.
                 * @example 1
                 */
                id: number;
                /**
                 * @description The name of the option
                 * @example High
                 */
                name: string;
            } | null;
            /** @description The value of the issue field */
            value: (string | number) | null;
        };
        /**
         * Issue Type
         * @description The type assigned to the issue. This is only present for issues in repositories where issue types are supported.
         */
        "issue-type": {
            /**
             * @description The color of the issue type.
             * @enum {string|null}
             */
            color?: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "pink" | "purple" | null;
            /**
             * Format: date-time
             * @description The time the issue type created.
             */
            created_at?: string;
            /** @description The description of the issue type. */
            description: string | null;
            /** @description The unique identifier of the issue type. */
            id: number;
            /** @description The enabled state of the issue type. */
            is_enabled?: boolean;
            /** @description The name of the issue type. */
            name: string;
            /** @description The node identifier of the issue type. */
            node_id: string;
            /**
             * Format: date-time
             * @description The time the issue type last updated.
             */
            updated_at?: string;
        } | null;
        /**
         * Link
         * @description Hypermedia Link
         */
        link: {
            href: string;
        };
        /**
         * Git User
         * @description Metaproperties for Git author/committer information.
         */
        "nullable-git-user": {
            /**
             * Format: date-time
             * @example "2007-10-29T02:42:39.000-07:00"
             */
            date?: string;
            /** @example "chris@ozmm.org" */
            email?: string;
            /** @example "Chris Wanstrath" */
            name?: string;
        } | null;
        /**
         * GitHub app
         * @description GitHub apps are a new way to extend GitHub. They can be installed directly on organizations and user accounts and granted access to specific repositories. They come with granular permissions and built-in webhooks. GitHub apps are first class actors within GitHub.
         */
        "nullable-integration": {
            /** @example "Iv1.25b5d1e65ffc4022" */
            client_id?: string;
            /**
             * Format: date-time
             * @example 2017-07-08T16:18:44-04:00
             */
            created_at: string;
            /** @example The description of the app. */
            description: string | null;
            /**
             * @description The list of events for the GitHub app. Note that the `installation_target`, `security_advisory`, and `meta` events are not included because they are global events and not specific to an installation.
             * @example [
             *       "label",
             *       "deployment"
             *     ]
             */
            events: string[];
            /**
             * Format: uri
             * @example https://example.com
             */
            external_url: string;
            /**
             * Format: uri
             * @example https://github.com/apps/super-ci
             */
            html_url: string;
            /**
             * @description Unique identifier of the GitHub app
             * @example 37
             */
            id: number;
            /**
             * @description The number of installations associated with the GitHub app. Only returned when the integration is requesting details about itself.
             * @example 5
             */
            installations_count?: number;
            /**
             * @description The name of the GitHub app
             * @example Probot Owners
             */
            name: string;
            /** @example MDExOkludGVncmF0aW9uMQ== */
            node_id: string;
            owner: components["schemas"]["simple-user"] | components["schemas"]["enterprise"];
            /**
             * @description The set of permissions for the GitHub app
             * @example {
             *       "deployments": "write",
             *       "issues": "read"
             *     }
             */
            permissions: {
                checks?: string;
                contents?: string;
                deployments?: string;
                issues?: string;
                metadata?: string;
            } & {
                [key: string]: string;
            };
            /**
             * @description The slug name of the GitHub app
             * @example probot-owners
             */
            slug?: string;
            /**
             * Format: date-time
             * @example 2017-07-08T16:18:44-04:00
             */
            updated_at: string;
        } | null;
        /**
         * Issue Comment
         * @description Comments provide a way for people to collaborate on an issue.
         */
        "nullable-issue-comment": {
            author_association?: components["schemas"]["author-association"];
            /**
             * @description Contents of the issue comment
             * @example What version of Safari were you using when you observed this bug?
             */
            body?: string;
            body_html?: string;
            body_text?: string;
            /**
             * Format: date-time
             * @example 2011-04-14T16:00:49Z
             */
            created_at: string;
            /** Format: uri */
            html_url: string;
            /**
             * Format: int64
             * @description Unique identifier of the issue comment
             * @example 42
             */
            id: number;
            /** Format: uri */
            issue_url: string;
            minimized?: components["schemas"]["nullable-issue-comment-minimized"];
            node_id: string;
            performed_via_github_app?: components["schemas"]["nullable-integration"];
            pin?: components["schemas"]["nullable-pinned-issue-comment"];
            reactions?: components["schemas"]["reaction-rollup"];
            /**
             * Format: date-time
             * @example 2011-04-14T16:00:49Z
             */
            updated_at: string;
            /**
             * Format: uri
             * @description URL for the issue comment
             * @example https://api.github.com/repositories/42/issues/comments/1
             */
            url: string;
            user: components["schemas"]["nullable-simple-user"];
        } | null;
        /**
         * Minimized Issue Comment
         * @description Details about why an issue comment was minimized.
         */
        "nullable-issue-comment-minimized": {
            /**
             * @description The reason the comment was minimized.
             * @example low-quality
             */
            reason: string | null;
        } | null;
        /**
         * License Simple
         * @description License Simple
         */
        "nullable-license-simple": {
            /** Format: uri */
            html_url?: string;
            /** @example mit */
            key: string;
            /** @example MIT License */
            name: string;
            /** @example MDc6TGljZW5zZW1pdA== */
            node_id: string;
            /** @example MIT */
            spdx_id: string | null;
            /**
             * Format: uri
             * @example https://api.github.com/licenses/mit
             */
            url: string | null;
        } | null;
        /**
         * Milestone
         * @description A collection of related issues and pull requests.
         */
        "nullable-milestone": {
            /**
             * Format: date-time
             * @example 2013-02-12T13:22:01Z
             */
            closed_at: string | null;
            /** @example 8 */
            closed_issues: number;
            /**
             * Format: date-time
             * @example 2011-04-10T20:09:31Z
             */
            created_at: string;
            creator: components["schemas"]["nullable-simple-user"];
            /** @example Tracking milestone for version 1.0 */
            description: string | null;
            /**
             * Format: date-time
             * @example 2012-10-09T23:39:01Z
             */
            due_on: string | null;
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/milestones/v1.0
             */
            html_url: string;
            /** @example 1002604 */
            id: number;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/milestones/1/labels
             */
            labels_url: string;
            /** @example MDk6TWlsZXN0b25lMTAwMjYwNA== */
            node_id: string;
            /**
             * @description The number of the milestone.
             * @example 42
             */
            number: number;
            /** @example 4 */
            open_issues: number;
            /**
             * @description The state of the milestone.
             * @default open
             * @example open
             * @enum {string}
             */
            state: "open" | "closed";
            /**
             * @description The title of the milestone.
             * @example v1.0
             */
            title: string;
            /**
             * Format: date-time
             * @example 2014-03-03T18:58:10Z
             */
            updated_at: string;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/milestones/1
             */
            url: string;
        } | null;
        /**
         * Pinned Issue Comment
         * @description Context around who pinned an issue comment and when it was pinned.
         */
        "nullable-pinned-issue-comment": {
            /**
             * Format: date-time
             * @example 2011-04-14T16:00:49Z
             */
            pinned_at: string;
            pinned_by: components["schemas"]["nullable-simple-user"];
        } | null;
        /**
         * Repository
         * @description A repository on GitHub.
         */
        "nullable-repository": {
            /**
             * @description Whether to allow Auto-merge to be used on pull requests.
             * @default false
             * @example false
             */
            allow_auto_merge: boolean;
            /** @description Whether to allow forking this repo */
            allow_forking?: boolean;
            /**
             * @description Whether to allow merge commits for pull requests.
             * @default true
             * @example true
             */
            allow_merge_commit: boolean;
            /**
             * @description Whether to allow rebase merges for pull requests.
             * @default true
             * @example true
             */
            allow_rebase_merge: boolean;
            /**
             * @description Whether to allow squash merges for pull requests.
             * @default true
             * @example true
             */
            allow_squash_merge: boolean;
            /**
             * @description Whether or not a pull request head branch that is behind its base branch can always be updated even if it is not required to be up to date before merging.
             * @default false
             * @example false
             */
            allow_update_branch: boolean;
            /** @description Whether anonymous git access is enabled for this repository */
            anonymous_access_enabled?: boolean;
            /** @example http://api.github.com/repos/octocat/Hello-World/{archive_format}{/ref} */
            archive_url: string;
            /**
             * @description Whether the repository is archived.
             * @default false
             */
            archived: boolean;
            /** @example http://api.github.com/repos/octocat/Hello-World/assignees{/user} */
            assignees_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/blobs{/sha} */
            blobs_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/branches{/branch} */
            branches_url: string;
            /** @example https://github.com/octocat/Hello-World.git */
            clone_url: string;
            /** @description The status of the code search index for this repository */
            code_search_index_status?: {
                lexical_commit_sha?: string;
                lexical_search_ok?: boolean;
            };
            /** @example http://api.github.com/repos/octocat/Hello-World/collaborators{/collaborator} */
            collaborators_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/comments{/number} */
            comments_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/commits{/sha} */
            commits_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/compare/{base}...{head} */
            compare_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/contents/{+path} */
            contents_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/contributors
             */
            contributors_url: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:01:12Z
             */
            created_at: string | null;
            /**
             * @description The default branch of the repository.
             * @example master
             */
            default_branch: string;
            /**
             * @description Whether to delete head branches when pull requests are merged
             * @default false
             * @example false
             */
            delete_branch_on_merge: boolean;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/deployments
             */
            deployments_url: string;
            /** @example This your first repo! */
            description: string | null;
            /** @description Returns whether or not this repository disabled. */
            disabled: boolean;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/downloads
             */
            downloads_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/events
             */
            events_url: string;
            fork: boolean;
            forks: number;
            /** @example 9 */
            forks_count: number;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/forks
             */
            forks_url: string;
            /** @example octocat/Hello-World */
            full_name: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/commits{/sha} */
            git_commits_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/refs{/sha} */
            git_refs_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/tags{/sha} */
            git_tags_url: string;
            /** @example git:github.com/octocat/Hello-World.git */
            git_url: string;
            /**
             * @description Whether discussions are enabled.
             * @default false
             * @example true
             */
            has_discussions: boolean;
            /**
             * @description Whether issues are enabled.
             * @default true
             * @example true
             */
            has_issues: boolean;
            has_pages: boolean;
            /**
             * @description Whether projects are enabled.
             * @default true
             * @example true
             */
            has_projects: boolean;
            /**
             * @description Whether pull requests are enabled.
             * @default true
             * @example true
             */
            has_pull_requests: boolean;
            /**
             * @description Whether the wiki is enabled.
             * @default true
             * @example true
             */
            has_wiki: boolean;
            /**
             * Format: uri
             * @example https://github.com
             */
            homepage: string | null;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/hooks
             */
            hooks_url: string;
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World
             */
            html_url: string;
            /**
             * Format: int64
             * @description Unique identifier of the repository
             * @example 42
             */
            id: number;
            /**
             * @description Whether this repository acts as a template that can be used to generate new repositories.
             * @default false
             * @example true
             */
            is_template: boolean;
            /** @example http://api.github.com/repos/octocat/Hello-World/issues/comments{/number} */
            issue_comment_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/issues/events{/number} */
            issue_events_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/issues{/number} */
            issues_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/keys{/key_id} */
            keys_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/labels{/name} */
            labels_url: string;
            language: string | null;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/languages
             */
            languages_url: string;
            license: components["schemas"]["nullable-license-simple"];
            /**
             * @description The default value for a merge commit message.
             *
             *     - `PR_TITLE` - default to the pull request's title.
             *     - `PR_BODY` - default to the pull request's body.
             *     - `BLANK` - default to a blank commit message.
             * @enum {string}
             */
            merge_commit_message?: "PR_BODY" | "PR_TITLE" | "BLANK";
            /**
             * @description The default value for a merge commit title.
             *
             *     - `PR_TITLE` - default to the pull request's title.
             *     - `MERGE_MESSAGE` - default to the classic title for a merge message (e.g., Merge pull request #123 from branch-name).
             * @enum {string}
             */
            merge_commit_title?: "PR_TITLE" | "MERGE_MESSAGE";
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/merges
             */
            merges_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/milestones{/number} */
            milestones_url: string;
            /**
             * Format: uri
             * @example git:git.example.com/octocat/Hello-World
             */
            mirror_url: string | null;
            /**
             * @description The name of the repository.
             * @example Team Environment
             */
            name: string;
            /** @example MDEwOlJlcG9zaXRvcnkxMjk2MjY5 */
            node_id: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/notifications{?since,all,participating} */
            notifications_url: string;
            open_issues: number;
            /** @example 0 */
            open_issues_count: number;
            owner: components["schemas"]["simple-user"];
            permissions?: {
                admin: boolean;
                maintain?: boolean;
                pull: boolean;
                push: boolean;
                triage?: boolean;
            };
            /**
             * @description Whether the repository is private or public.
             * @default false
             */
            private: boolean;
            /**
             * @description The policy controlling who can create pull requests: all or collaborators_only.
             * @example all
             * @enum {string}
             */
            pull_request_creation_policy?: "all" | "collaborators_only";
            /** @example http://api.github.com/repos/octocat/Hello-World/pulls{/number} */
            pulls_url: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:06:43Z
             */
            pushed_at: string | null;
            /** @example http://api.github.com/repos/octocat/Hello-World/releases{/id} */
            releases_url: string;
            /**
             * @description The size of the repository, in kilobytes. Size is calculated hourly. When a repository is initially created, the size is 0.
             * @example 108
             */
            size: number;
            /**
             * @description The default value for a squash merge commit message:
             *
             *     - `PR_BODY` - default to the pull request's body.
             *     - `COMMIT_MESSAGES` - default to the branch's commit messages.
             *     - `BLANK` - default to a blank commit message.
             * @enum {string}
             */
            squash_merge_commit_message?: "PR_BODY" | "COMMIT_MESSAGES" | "BLANK";
            /**
             * @description The default value for a squash merge commit title:
             *
             *     - `PR_TITLE` - default to the pull request's title.
             *     - `COMMIT_OR_PR_TITLE` - default to the commit's title (if only one commit) or the pull request's title (when more than one commit).
             * @enum {string}
             */
            squash_merge_commit_title?: "PR_TITLE" | "COMMIT_OR_PR_TITLE";
            /** @example git@github.com:octocat/Hello-World.git */
            ssh_url: string;
            /** @example 80 */
            stargazers_count: number;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/stargazers
             */
            stargazers_url: string;
            /** @example "2020-07-09T00:17:42Z" */
            starred_at?: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/statuses/{sha} */
            statuses_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/subscribers
             */
            subscribers_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/subscription
             */
            subscription_url: string;
            /**
             * Format: uri
             * @example https://svn.github.com/octocat/Hello-World
             */
            svn_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/tags
             */
            tags_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/teams
             */
            teams_url: string;
            temp_clone_token?: string;
            topics?: string[];
            /** @example http://api.github.com/repos/octocat/Hello-World/git/trees{/sha} */
            trees_url: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:14:43Z
             */
            updated_at: string | null;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World
             */
            url: string;
            /**
             * @description The repository visibility: public, private, or internal.
             * @default public
             */
            visibility: string;
            watchers: number;
            /** @example 80 */
            watchers_count: number;
            /**
             * @description Whether to require contributors to sign off on web-based commits
             * @default false
             */
            web_commit_signoff_required: boolean;
        } | null;
        /**
         * Simple User
         * @description A GitHub user.
         */
        "nullable-simple-user": {
            /**
             * Format: uri
             * @example https://github.com/images/error/octocat_happy.gif
             */
            avatar_url: string;
            email?: string | null;
            /** @example https://api.github.com/users/octocat/events{/privacy} */
            events_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/followers
             */
            followers_url: string;
            /** @example https://api.github.com/users/octocat/following{/other_user} */
            following_url: string;
            /** @example https://api.github.com/users/octocat/gists{/gist_id} */
            gists_url: string;
            /** @example 41d064eb2195891e12d0413f63227ea7 */
            gravatar_id: string | null;
            /**
             * Format: uri
             * @example https://github.com/octocat
             */
            html_url: string;
            /**
             * Format: int64
             * @example 1
             */
            id: number;
            /** @example octocat */
            login: string;
            name?: string | null;
            /** @example MDQ6VXNlcjE= */
            node_id: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/orgs
             */
            organizations_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/received_events
             */
            received_events_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/repos
             */
            repos_url: string;
            site_admin: boolean;
            /** @example "2020-07-09T00:17:55Z" */
            starred_at?: string;
            /** @example https://api.github.com/users/octocat/starred{/owner}{/repo} */
            starred_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/subscriptions
             */
            subscriptions_url: string;
            /** @example User */
            type: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat
             */
            url: string;
            /** @example public */
            user_view_type?: string;
        } | null;
        /**
         * Team Simple
         * @description Groups of organization members that gives permissions on specified repositories.
         */
        "nullable-team-simple": {
            /**
             * @description Description of the team
             * @example A great team.
             */
            description: string | null;
            /**
             * @description Unique identifier of the enterprise to which this team belongs
             * @example 42
             */
            enterprise_id?: number;
            /**
             * Format: uri
             * @example https://github.com/orgs/rails/teams/core
             */
            html_url: string;
            /**
             * @description Unique identifier of the team
             * @example 1
             */
            id: number;
            /**
             * @description Distinguished Name (DN) that team maps to within LDAP environment
             * @example uid=example,ou=users,dc=github,dc=com
             */
            ldap_dn?: string;
            /** @example https://api.github.com/organizations/1/team/1/members{/member} */
            members_url: string;
            /**
             * @description Name of the team
             * @example Justice League
             */
            name: string;
            /** @example MDQ6VGVhbTE= */
            node_id: string;
            /**
             * @description The notification setting the team has set
             * @example notifications_enabled
             */
            notification_setting?: string;
            /**
             * @description Unique identifier of the organization to which this team belongs
             * @example 37
             */
            organization_id?: number;
            /**
             * @description Permission that the team will have for its repositories
             * @example admin
             */
            permission: string;
            /**
             * @description The level of privacy this team should have
             * @example closed
             */
            privacy?: string;
            /**
             * Format: uri
             * @example https://api.github.com/organizations/1/team/1/repos
             */
            repositories_url: string;
            /** @example justice-league */
            slug: string;
            /**
             * @description The ownership type of the team
             * @enum {string}
             */
            type: "enterprise" | "organization";
            /**
             * Format: uri
             * @description URL for the team
             * @example https://api.github.com/organizations/1/team/1
             */
            url: string;
        } | null;
        /**
         * Private User
         * @description Private User
         */
        "private-user": {
            /**
             * Format: uri
             * @example https://github.com/images/error/octocat_happy.gif
             */
            avatar_url: string;
            /** @example There once was... */
            bio: string | null;
            /** @example https://github.com/blog */
            blog: string | null;
            business_plus?: boolean;
            /** @example 8 */
            collaborators: number;
            /** @example GitHub */
            company: string | null;
            /**
             * Format: date-time
             * @example 2008-01-14T04:33:35Z
             */
            created_at: string;
            /** @example 10000 */
            disk_usage: number;
            /**
             * Format: email
             * @example octocat@github.com
             */
            email: string | null;
            /** @example https://api.github.com/users/octocat/events{/privacy} */
            events_url: string;
            /** @example 20 */
            followers: number;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/followers
             */
            followers_url: string;
            /** @example 0 */
            following: number;
            /** @example https://api.github.com/users/octocat/following{/other_user} */
            following_url: string;
            /** @example https://api.github.com/users/octocat/gists{/gist_id} */
            gists_url: string;
            /** @example 41d064eb2195891e12d0413f63227ea7 */
            gravatar_id: string | null;
            hireable: boolean | null;
            /**
             * Format: uri
             * @example https://github.com/octocat
             */
            html_url: string;
            /**
             * Format: int64
             * @example 1
             */
            id: number;
            ldap_dn?: string;
            /** @example San Francisco */
            location: string | null;
            /** @example octocat */
            login: string;
            /** @example monalisa octocat */
            name: string | null;
            /** @example MDQ6VXNlcjE= */
            node_id: string;
            /**
             * Format: email
             * @example octocat@github.com
             */
            notification_email?: string | null;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/orgs
             */
            organizations_url: string;
            /** @example 100 */
            owned_private_repos: number;
            plan?: {
                collaborators: number;
                name: string;
                private_repos: number;
                space: number;
            };
            /** @example 81 */
            private_gists: number;
            /** @example 1 */
            public_gists: number;
            /** @example 2 */
            public_repos: number;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/received_events
             */
            received_events_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/repos
             */
            repos_url: string;
            site_admin: boolean;
            /** @example https://api.github.com/users/octocat/starred{/owner}{/repo} */
            starred_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/subscriptions
             */
            subscriptions_url: string;
            /** @example 100 */
            total_private_repos: number;
            /** @example monalisa */
            twitter_username?: string | null;
            /** @example true */
            two_factor_authentication: boolean;
            /** @example User */
            type: string;
            /**
             * Format: date-time
             * @example 2008-01-14T04:33:35Z
             */
            updated_at: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat
             */
            url: string;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            user_view_type: "private";
        };
        /**
         * Public User
         * @description Public User
         */
        "public-user": {
            /** Format: uri */
            avatar_url: string;
            bio: string | null;
            blog: string | null;
            /** @example 3 */
            collaborators?: number;
            company: string | null;
            /** Format: date-time */
            created_at: string;
            /** @example 1 */
            disk_usage?: number;
            /** Format: email */
            email: string | null;
            events_url: string;
            followers: number;
            /** Format: uri */
            followers_url: string;
            following: number;
            following_url: string;
            gists_url: string;
            gravatar_id: string | null;
            hireable: boolean | null;
            /** Format: uri */
            html_url: string;
            /** Format: int64 */
            id: number;
            location: string | null;
            login: string;
            name: string | null;
            node_id: string;
            /** Format: email */
            notification_email?: string | null;
            /** Format: uri */
            organizations_url: string;
            /** @example 2 */
            owned_private_repos?: number;
            plan?: {
                collaborators: number;
                name: string;
                private_repos: number;
                space: number;
            };
            /** @example 1 */
            private_gists?: number;
            public_gists: number;
            public_repos: number;
            /** Format: uri */
            received_events_url: string;
            /** Format: uri */
            repos_url: string;
            site_admin: boolean;
            starred_url: string;
            /** Format: uri */
            subscriptions_url: string;
            /** @example 2 */
            total_private_repos?: number;
            twitter_username?: string | null;
            type: string;
            /** Format: date-time */
            updated_at: string;
            /** Format: uri */
            url: string;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            user_view_type: "public";
        };
        /**
         * Pull Request Simple
         * @description Pull Request Simple
         */
        "pull-request-simple": {
            _links: {
                comments: components["schemas"]["link"];
                commits: components["schemas"]["link"];
                html: components["schemas"]["link"];
                issue: components["schemas"]["link"];
                review_comment: components["schemas"]["link"];
                review_comments: components["schemas"]["link"];
                self: components["schemas"]["link"];
                statuses: components["schemas"]["link"];
            };
            /** @example too heated */
            active_lock_reason?: string | null;
            assignees?: components["schemas"]["simple-user"][];
            author_association: components["schemas"]["author-association"];
            auto_merge: components["schemas"]["auto-merge"];
            base: {
                label: string;
                ref: string;
                repo: components["schemas"]["repository"];
                sha: string;
                user: components["schemas"]["nullable-simple-user"];
            };
            /** @example Please pull these awesome changes */
            body: string | null;
            /**
             * Format: date-time
             * @example 2011-01-26T19:01:12Z
             */
            closed_at: string | null;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/issues/1347/comments
             */
            comments_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/pulls/1347/commits
             */
            commits_url: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:01:12Z
             */
            created_at: string;
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/pull/1347.diff
             */
            diff_url: string;
            /**
             * @description Indicates whether or not the pull request is a draft.
             * @example false
             */
            draft?: boolean;
            head: {
                label: string;
                ref: string;
                repo: components["schemas"]["repository"];
                sha: string;
                user: components["schemas"]["nullable-simple-user"];
            };
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/pull/1347
             */
            html_url: string;
            /**
             * Format: int64
             * @example 1
             */
            id: number;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/issues/1347
             */
            issue_url: string;
            labels: {
                /** @description The user who archived the label, or `null` if it has not been archived. */
                archived_by: components["schemas"]["simple-user"] | null;
                color: string;
                default: boolean;
                description: string;
                /** Format: int64 */
                id: number;
                name: string;
                node_id: string;
                url: string;
            }[];
            /** @example true */
            locked: boolean;
            /**
             * Format: date-time
             * @example 2011-01-26T19:01:12Z
             */
            merged_at: string | null;
            milestone: components["schemas"]["nullable-milestone"];
            /** @example MDExOlB1bGxSZXF1ZXN0MQ== */
            node_id: string;
            /** @example 1347 */
            number: number;
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World/pull/1347.patch
             */
            patch_url: string;
            requested_reviewers?: components["schemas"]["simple-user"][];
            requested_teams?: components["schemas"]["team"][];
            /** @example https://api.github.com/repos/octocat/Hello-World/pulls/comments{/number} */
            review_comment_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/pulls/1347/comments
             */
            review_comments_url: string;
            stack?: components["schemas"]["pull-request-stack"];
            /** @example open */
            state: string;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/statuses/6dcb09b5b57875f334f61aebed695e2e4193db5e
             */
            statuses_url: string;
            /** @example new-feature */
            title: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:01:12Z
             */
            updated_at: string;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World/pulls/1347
             */
            url: string;
            user: components["schemas"]["nullable-simple-user"];
        };
        /**
         * Pull Request Stack
         * @description The stack information associated with a pull request.
         */
        "pull-request-stack": {
            base: {
                /** @description The base ref of the stack this pull request belongs to. */
                ref: string;
                /** @description The base SHA of the stack this pull request belongs to. */
                sha: string;
            };
            /** @description The ID of the stack that this pull request belongs to. */
            id?: number;
            /** @description The number of the stack that this pull request belongs to. */
            number?: number;
            /** @description The one-based position of this pull request within the stack, where 1 is the bottom of the stack. */
            position?: number;
            /** @description The total number of pull requests in the stack. */
            size?: number;
        } | null;
        /** Reaction Rollup */
        "reaction-rollup": {
            "-1": number;
            "+1": number;
            confused: number;
            eyes: number;
            heart: number;
            hooray: number;
            laugh: number;
            rocket: number;
            total_count: number;
            /** Format: uri */
            url: string;
        };
        /**
         * Release
         * @description A release.
         */
        release: {
            assets: components["schemas"]["release-asset"][];
            /** Format: uri */
            assets_url: string;
            author: components["schemas"]["simple-user"];
            body?: string | null;
            body_html?: string;
            body_text?: string;
            /** Format: date-time */
            created_at: string;
            /**
             * Format: uri
             * @description The URL of the release discussion.
             */
            discussion_url?: string;
            /**
             * @description true to create a draft (unpublished) release, false to create a published one.
             * @example false
             */
            draft: boolean;
            /** Format: uri */
            html_url: string;
            id: number;
            /**
             * @description Whether or not the release is immutable.
             * @example false
             */
            immutable?: boolean;
            mentions_count?: number;
            name: string | null;
            node_id: string;
            /**
             * @description Whether to identify the release as a prerelease or a full release.
             * @example false
             */
            prerelease: boolean;
            /** Format: date-time */
            published_at: string | null;
            reactions?: components["schemas"]["reaction-rollup"];
            /**
             * @description The name of the tag.
             * @example v1.0.0
             */
            tag_name: string;
            /** Format: uri */
            tarball_url: string | null;
            /**
             * @description Specifies the commitish value that determines where the Git tag is created from.
             * @example master
             */
            target_commitish: string;
            /** Format: date-time */
            updated_at?: string | null;
            upload_url: string;
            /** Format: uri */
            url: string;
            /** Format: uri */
            zipball_url: string | null;
        };
        /**
         * Release Asset
         * @description Data related to a release.
         */
        "release-asset": {
            /** Format: uri */
            browser_download_url: string;
            content_type: string;
            /** Format: date-time */
            created_at: string;
            digest: string | null;
            download_count: number;
            id: number;
            label: string | null;
            /**
             * @description The file name of the asset.
             * @example Team Environment
             */
            name: string;
            node_id: string;
            size: number;
            /**
             * @description State of the release asset.
             * @enum {string}
             */
            state: "uploaded" | "open";
            /** Format: date-time */
            updated_at: string;
            uploader: components["schemas"]["nullable-simple-user"];
            /** Format: uri */
            url: string;
        };
        /**
         * Repository
         * @description A repository on GitHub.
         */
        repository: {
            /**
             * @description Whether to allow Auto-merge to be used on pull requests.
             * @default false
             * @example false
             */
            allow_auto_merge: boolean;
            /** @description Whether to allow forking this repo */
            allow_forking?: boolean;
            /**
             * @description Whether to allow merge commits for pull requests.
             * @default true
             * @example true
             */
            allow_merge_commit: boolean;
            /**
             * @description Whether to allow rebase merges for pull requests.
             * @default true
             * @example true
             */
            allow_rebase_merge: boolean;
            /**
             * @description Whether to allow squash merges for pull requests.
             * @default true
             * @example true
             */
            allow_squash_merge: boolean;
            /**
             * @description Whether or not a pull request head branch that is behind its base branch can always be updated even if it is not required to be up to date before merging.
             * @default false
             * @example false
             */
            allow_update_branch: boolean;
            /** @description Whether anonymous git access is enabled for this repository */
            anonymous_access_enabled?: boolean;
            /** @example http://api.github.com/repos/octocat/Hello-World/{archive_format}{/ref} */
            archive_url: string;
            /**
             * @description Whether the repository is archived.
             * @default false
             */
            archived: boolean;
            /** @example http://api.github.com/repos/octocat/Hello-World/assignees{/user} */
            assignees_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/blobs{/sha} */
            blobs_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/branches{/branch} */
            branches_url: string;
            /** @example https://github.com/octocat/Hello-World.git */
            clone_url: string;
            /** @description The status of the code search index for this repository */
            code_search_index_status?: {
                lexical_commit_sha?: string;
                lexical_search_ok?: boolean;
            };
            /** @example http://api.github.com/repos/octocat/Hello-World/collaborators{/collaborator} */
            collaborators_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/comments{/number} */
            comments_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/commits{/sha} */
            commits_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/compare/{base}...{head} */
            compare_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/contents/{+path} */
            contents_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/contributors
             */
            contributors_url: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:01:12Z
             */
            created_at: string | null;
            /**
             * @description The default branch of the repository.
             * @example master
             */
            default_branch: string;
            /**
             * @description Whether to delete head branches when pull requests are merged
             * @default false
             * @example false
             */
            delete_branch_on_merge: boolean;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/deployments
             */
            deployments_url: string;
            /** @example This your first repo! */
            description: string | null;
            /** @description Returns whether or not this repository disabled. */
            disabled: boolean;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/downloads
             */
            downloads_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/events
             */
            events_url: string;
            fork: boolean;
            forks: number;
            /** @example 9 */
            forks_count: number;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/forks
             */
            forks_url: string;
            /** @example octocat/Hello-World */
            full_name: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/commits{/sha} */
            git_commits_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/refs{/sha} */
            git_refs_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/git/tags{/sha} */
            git_tags_url: string;
            /** @example git:github.com/octocat/Hello-World.git */
            git_url: string;
            /**
             * @description Whether discussions are enabled.
             * @default false
             * @example true
             */
            has_discussions: boolean;
            /**
             * @description Whether issues are enabled.
             * @default true
             * @example true
             */
            has_issues: boolean;
            has_pages: boolean;
            /**
             * @description Whether projects are enabled.
             * @default true
             * @example true
             */
            has_projects: boolean;
            /**
             * @description Whether pull requests are enabled.
             * @default true
             * @example true
             */
            has_pull_requests: boolean;
            /**
             * @description Whether the wiki is enabled.
             * @default true
             * @example true
             */
            has_wiki: boolean;
            /**
             * Format: uri
             * @example https://github.com
             */
            homepage: string | null;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/hooks
             */
            hooks_url: string;
            /**
             * Format: uri
             * @example https://github.com/octocat/Hello-World
             */
            html_url: string;
            /**
             * Format: int64
             * @description Unique identifier of the repository
             * @example 42
             */
            id: number;
            /**
             * @description Whether this repository acts as a template that can be used to generate new repositories.
             * @default false
             * @example true
             */
            is_template: boolean;
            /** @example http://api.github.com/repos/octocat/Hello-World/issues/comments{/number} */
            issue_comment_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/issues/events{/number} */
            issue_events_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/issues{/number} */
            issues_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/keys{/key_id} */
            keys_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/labels{/name} */
            labels_url: string;
            language: string | null;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/languages
             */
            languages_url: string;
            license: components["schemas"]["nullable-license-simple"];
            /**
             * @description The default value for a merge commit message.
             *
             *     - `PR_TITLE` - default to the pull request's title.
             *     - `PR_BODY` - default to the pull request's body.
             *     - `BLANK` - default to a blank commit message.
             * @enum {string}
             */
            merge_commit_message?: "PR_BODY" | "PR_TITLE" | "BLANK";
            /**
             * @description The default value for a merge commit title.
             *
             *     - `PR_TITLE` - default to the pull request's title.
             *     - `MERGE_MESSAGE` - default to the classic title for a merge message (e.g., Merge pull request #123 from branch-name).
             * @enum {string}
             */
            merge_commit_title?: "PR_TITLE" | "MERGE_MESSAGE";
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/merges
             */
            merges_url: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/milestones{/number} */
            milestones_url: string;
            /**
             * Format: uri
             * @example git:git.example.com/octocat/Hello-World
             */
            mirror_url: string | null;
            /**
             * @description The name of the repository.
             * @example Team Environment
             */
            name: string;
            /** @example MDEwOlJlcG9zaXRvcnkxMjk2MjY5 */
            node_id: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/notifications{?since,all,participating} */
            notifications_url: string;
            open_issues: number;
            /** @example 0 */
            open_issues_count: number;
            owner: components["schemas"]["simple-user"];
            permissions?: {
                admin: boolean;
                maintain?: boolean;
                pull: boolean;
                push: boolean;
                triage?: boolean;
            };
            /**
             * @description Whether the repository is private or public.
             * @default false
             */
            private: boolean;
            /**
             * @description The policy controlling who can create pull requests: all or collaborators_only.
             * @example all
             * @enum {string}
             */
            pull_request_creation_policy?: "all" | "collaborators_only";
            /** @example http://api.github.com/repos/octocat/Hello-World/pulls{/number} */
            pulls_url: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:06:43Z
             */
            pushed_at: string | null;
            /** @example http://api.github.com/repos/octocat/Hello-World/releases{/id} */
            releases_url: string;
            /**
             * @description The size of the repository, in kilobytes. Size is calculated hourly. When a repository is initially created, the size is 0.
             * @example 108
             */
            size: number;
            /**
             * @description The default value for a squash merge commit message:
             *
             *     - `PR_BODY` - default to the pull request's body.
             *     - `COMMIT_MESSAGES` - default to the branch's commit messages.
             *     - `BLANK` - default to a blank commit message.
             * @enum {string}
             */
            squash_merge_commit_message?: "PR_BODY" | "COMMIT_MESSAGES" | "BLANK";
            /**
             * @description The default value for a squash merge commit title:
             *
             *     - `PR_TITLE` - default to the pull request's title.
             *     - `COMMIT_OR_PR_TITLE` - default to the commit's title (if only one commit) or the pull request's title (when more than one commit).
             * @enum {string}
             */
            squash_merge_commit_title?: "PR_TITLE" | "COMMIT_OR_PR_TITLE";
            /** @example git@github.com:octocat/Hello-World.git */
            ssh_url: string;
            /** @example 80 */
            stargazers_count: number;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/stargazers
             */
            stargazers_url: string;
            /** @example "2020-07-09T00:17:42Z" */
            starred_at?: string;
            /** @example http://api.github.com/repos/octocat/Hello-World/statuses/{sha} */
            statuses_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/subscribers
             */
            subscribers_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/subscription
             */
            subscription_url: string;
            /**
             * Format: uri
             * @example https://svn.github.com/octocat/Hello-World
             */
            svn_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/tags
             */
            tags_url: string;
            /**
             * Format: uri
             * @example http://api.github.com/repos/octocat/Hello-World/teams
             */
            teams_url: string;
            temp_clone_token?: string;
            topics?: string[];
            /** @example http://api.github.com/repos/octocat/Hello-World/git/trees{/sha} */
            trees_url: string;
            /**
             * Format: date-time
             * @example 2011-01-26T19:14:43Z
             */
            updated_at: string | null;
            /**
             * Format: uri
             * @example https://api.github.com/repos/octocat/Hello-World
             */
            url: string;
            /**
             * @description The repository visibility: public, private, or internal.
             * @default public
             */
            visibility: string;
            watchers: number;
            /** @example 80 */
            watchers_count: number;
            /**
             * @description Whether to require contributors to sign off on web-based commits
             * @default false
             */
            web_commit_signoff_required: boolean;
        };
        "security-and-analysis": {
            /**
             * @description Enable or disable GitHub Advanced Security for the repository.
             *
             *     For standalone Code Scanning or Secret Protection products, this parameter cannot be used.
             */
            advanced_security?: {
                /** @enum {string} */
                status?: "enabled" | "disabled";
            };
            code_security?: {
                /** @enum {string} */
                status?: "enabled" | "disabled";
            };
            /** @description Enable or disable Dependabot security updates for the repository. */
            dependabot_security_updates?: {
                /**
                 * @description The enablement status of Dependabot security updates for the repository.
                 * @enum {string}
                 */
                status?: "enabled" | "disabled";
            };
            secret_scanning?: {
                /** @enum {string} */
                status?: "enabled" | "disabled";
            };
            secret_scanning_ai_detection?: {
                /** @enum {string} */
                status?: "enabled" | "disabled";
            };
            secret_scanning_delegated_alert_dismissal?: {
                /** @enum {string} */
                status?: "enabled" | "disabled";
            };
            secret_scanning_delegated_bypass?: {
                /** @enum {string} */
                status?: "enabled" | "disabled";
            };
            secret_scanning_delegated_bypass_options?: {
                /** @description The bypass reviewers for secret scanning delegated bypass */
                reviewers?: {
                    /**
                     * @description The bypass mode for the reviewer
                     * @default ALWAYS
                     * @enum {string}
                     */
                    mode: "ALWAYS" | "EXEMPT";
                    /** @description The ID of the team or role selected as a bypass reviewer */
                    reviewer_id: number;
                    /**
                     * @description The type of the bypass reviewer
                     * @enum {string}
                     */
                    reviewer_type: "TEAM" | "ROLE";
                }[];
            };
            secret_scanning_non_provider_patterns?: {
                /** @enum {string} */
                status?: "enabled" | "disabled";
            };
            secret_scanning_push_protection?: {
                /** @enum {string} */
                status?: "enabled" | "disabled";
            };
        } | null;
        /**
         * Simple User
         * @description A GitHub user.
         */
        "simple-user": {
            /**
             * Format: uri
             * @example https://github.com/images/error/octocat_happy.gif
             */
            avatar_url: string;
            email?: string | null;
            /** @example https://api.github.com/users/octocat/events{/privacy} */
            events_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/followers
             */
            followers_url: string;
            /** @example https://api.github.com/users/octocat/following{/other_user} */
            following_url: string;
            /** @example https://api.github.com/users/octocat/gists{/gist_id} */
            gists_url: string;
            /** @example 41d064eb2195891e12d0413f63227ea7 */
            gravatar_id: string | null;
            /**
             * Format: uri
             * @example https://github.com/octocat
             */
            html_url: string;
            /**
             * Format: int64
             * @example 1
             */
            id: number;
            /** @example octocat */
            login: string;
            name?: string | null;
            /** @example MDQ6VXNlcjE= */
            node_id: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/orgs
             */
            organizations_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/received_events
             */
            received_events_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/repos
             */
            repos_url: string;
            site_admin: boolean;
            /** @example "2020-07-09T00:17:55Z" */
            starred_at?: string;
            /** @example https://api.github.com/users/octocat/starred{/owner}{/repo} */
            starred_url: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat/subscriptions
             */
            subscriptions_url: string;
            /** @example User */
            type: string;
            /**
             * Format: uri
             * @example https://api.github.com/users/octocat
             */
            url: string;
            /** @example public */
            user_view_type?: string;
        };
        /** Sub-issues Summary */
        "sub-issues-summary": {
            completed: number;
            percent_completed: number;
            total: number;
        };
        /**
         * Team
         * @description Groups of organization members that gives permissions on specified repositories.
         */
        team: {
            /**
             * @description How the team's access to the repository was granted. This property is only
             *     present when the team is returned in a repository context, such as
             *     `GET /repos/{owner}/{repo}/teams`.
             * @example direct
             * @enum {string}
             */
            access_source?: "direct" | "organization" | "enterprise";
            description: string | null;
            /**
             * @description Unique identifier of the enterprise to which this team belongs
             * @example 42
             */
            enterprise_id?: number;
            /**
             * Format: uri
             * @example https://github.com/orgs/rails/teams/core
             */
            html_url: string;
            id: number;
            members_url: string;
            name: string;
            node_id: string;
            notification_setting?: string;
            /**
             * @description Unique identifier of the organization to which this team belongs
             * @example 37
             */
            organization_id?: number;
            parent: components["schemas"]["nullable-team-simple"];
            permission: string;
            permissions?: {
                admin: boolean;
                maintain: boolean;
                pull: boolean;
                push: boolean;
                triage: boolean;
            };
            privacy?: string;
            /** Format: uri */
            repositories_url: string;
            slug: string;
            /**
             * @description The ownership type of the team
             * @enum {string}
             */
            type: "enterprise" | "organization";
            /** Format: uri */
            url: string;
        };
        /**
         * Validation Error
         * @description Validation Error
         */
        "validation-error": {
            documentation_url: string;
            errors?: {
                code: string;
                field?: string;
                index?: number;
                message?: string;
                resource?: string;
                value?: (string | null) | (number | null) | (string[] | null);
            }[];
            message: string;
        };
        /** Verification */
        verification: {
            payload: string | null;
            reason: string;
            signature: string | null;
            verified: boolean;
            verified_at: string | null;
        };
    };
    responses: {
        /** @description Forbidden */
        forbidden: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["basic-error"];
            };
        };
        /** @description Internal Error */
        internal_error: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["basic-error"];
            };
        };
        /** @description Moved permanently */
        moved_permanently: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["basic-error"];
            };
        };
        /** @description Resource not found */
        not_found: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["basic-error"];
            };
        };
        /** @description Not modified */
        not_modified: {
            headers: {
                [name: string]: unknown;
            };
            content?: never;
        };
        /** @description Requires authentication */
        requires_authentication: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["basic-error"];
            };
        };
        /** @description Service unavailable */
        service_unavailable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": {
                    code?: string;
                    documentation_url?: string;
                    message?: string;
                };
            };
        };
        /** @description Validation failed, or the endpoint has been spammed. */
        validation_failed: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["validation-error"];
            };
        };
    };
    parameters: {
        /** @description The direction to sort the results by. */
        direction: "asc" | "desc";
        /** @description The unique identifier of the installation. */
        "installation-id": number;
        /** @description A list of comma separated label names. Example: `bug,ui,@high` */
        labels: string;
        /** @description The account owner of the repository. The name is not case sensitive. */
        owner: string;
        /** @description The page number of the results to fetch. For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
        page: number;
        /** @description The number of results per page (max 100). For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
        "per-page": number;
        /** @description The number that identifies the pull request. */
        "pull-number": number;
        /** @description The name of the repository without the `.git` extension. The name is not case sensitive. */
        repo: string;
        /** @description Only show results that were last updated after the given time. This is a timestamp in [ISO 8601](https://en.wikipedia.org/wiki/ISO_8601) format: `YYYY-MM-DDTHH:MM:SSZ`. */
        since: string;
        /** @description The property to sort the results by. */
        sort: "created" | "updated";
    };
    requestBodies: never;
    headers: {
        /** @example <https://api.github.com/resource?page=2>; rel="next", <https://api.github.com/resource?page=5>; rel="last" */
        link: string;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    "repos/get": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description The account owner of the repository. The name is not case sensitive. */
                owner: components["parameters"]["owner"];
                /** @description The name of the repository without the `.git` extension. The name is not case sensitive. */
                repo: components["parameters"]["repo"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["full-repository"];
                };
            };
            301: components["responses"]["moved_permanently"];
            403: components["responses"]["forbidden"];
            404: components["responses"]["not_found"];
        };
    };
    "repos/compare-commits": {
        parameters: {
            query?: {
                /** @description The page number of the results to fetch. For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                page?: components["parameters"]["page"];
                /** @description The number of results per page (max 100). For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                per_page?: components["parameters"]["per-page"];
            };
            header?: never;
            path: {
                /** @description The base branch and head branch to compare. This parameter expects the format `BASE...HEAD`. Both must be branch names in `repo`. To compare with a branch that exists in a different repository in the same network as `repo`, the `basehead` parameter expects the format `USERNAME:BASE...USERNAME:HEAD`. */
                basehead: string;
                /** @description The account owner of the repository. The name is not case sensitive. */
                owner: components["parameters"]["owner"];
                /** @description The name of the repository without the `.git` extension. The name is not case sensitive. */
                repo: components["parameters"]["repo"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["commit-comparison"];
                    "application/vnd.github.diff": string;
                    "application/vnd.github.patch": string;
                };
            };
            404: components["responses"]["not_found"];
            422: components["responses"]["validation_failed"];
            500: components["responses"]["internal_error"];
            503: components["responses"]["service_unavailable"];
        };
    };
    "issues/list-for-repo": {
        parameters: {
            query?: {
                /** @description Can be the name of a user. Pass in `none` for issues with no assigned user, and `*` for issues assigned to any user. */
                assignee?: string;
                /** @description The user that created the issue. */
                creator?: string;
                /** @description The direction to sort the results by. */
                direction?: components["parameters"]["direction"];
                /**
                 * @description A comma-separated list of issue field filters in `field_slug:value` format.
                 *     Only issues matching all specified field values are returned.
                 *     Requires issue fields to be enabled for the repository. Issue fields are
                 *     not available for user-owned repositories, and field availability for
                 *     organization-owned public repositories depends on the organization's
                 *     visibility settings. For example, `priority:Urgent,severity:High` filters
                 *     issues where the `priority` field is `Urgent` AND the `severity` field is
                 *     `High`.
                 */
                issue_field_values?: string;
                /** @description A list of comma separated label names. Example: `bug,ui,@high` */
                labels?: components["parameters"]["labels"];
                /** @description A user that's mentioned in the issue. */
                mentioned?: string;
                /** @description If an `integer` is passed, it should refer to a milestone by its `number` field. If the string `*` is passed, issues with any milestone are accepted. If the string `none` is passed, issues without milestones are returned. */
                milestone?: string;
                /** @description The page number of the results to fetch. For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                page?: components["parameters"]["page"];
                /** @description The number of results per page (max 100). For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                per_page?: components["parameters"]["per-page"];
                /** @description Only show results that were last updated after the given time. This is a timestamp in [ISO 8601](https://en.wikipedia.org/wiki/ISO_8601) format: `YYYY-MM-DDTHH:MM:SSZ`. */
                since?: components["parameters"]["since"];
                /** @description What to sort results by. */
                sort?: "created" | "updated" | "comments";
                /** @description Indicates the state of the issues to return. */
                state?: "open" | "closed" | "all";
                /** @description Can be the name of an issue type. If the string `*` is passed, issues with any type are accepted. If the string `none` is passed, issues without type are returned. */
                type?: string;
            };
            header?: never;
            path: {
                /** @description The account owner of the repository. The name is not case sensitive. */
                owner: components["parameters"]["owner"];
                /** @description The name of the repository without the `.git` extension. The name is not case sensitive. */
                repo: components["parameters"]["repo"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Response */
            200: {
                headers: {
                    Link: components["headers"]["link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["issue"][];
                };
            };
            301: components["responses"]["moved_permanently"];
            404: components["responses"]["not_found"];
            422: components["responses"]["validation_failed"];
        };
    };
    "issues/list-comments-for-repo": {
        parameters: {
            query?: {
                /** @description Either `asc` or `desc`. Ignored without the `sort` parameter. */
                direction?: "asc" | "desc";
                /** @description The page number of the results to fetch. For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                page?: components["parameters"]["page"];
                /** @description The number of results per page (max 100). For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                per_page?: components["parameters"]["per-page"];
                /** @description Only show results that were last updated after the given time. This is a timestamp in [ISO 8601](https://en.wikipedia.org/wiki/ISO_8601) format: `YYYY-MM-DDTHH:MM:SSZ`. */
                since?: components["parameters"]["since"];
                /** @description The property to sort the results by. */
                sort?: components["parameters"]["sort"];
            };
            header?: never;
            path: {
                /** @description The account owner of the repository. The name is not case sensitive. */
                owner: components["parameters"]["owner"];
                /** @description The name of the repository without the `.git` extension. The name is not case sensitive. */
                repo: components["parameters"]["repo"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Response */
            200: {
                headers: {
                    Link: components["headers"]["link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["issue-comment"][];
                };
            };
            404: components["responses"]["not_found"];
            422: components["responses"]["validation_failed"];
        };
    };
    "pulls/list": {
        parameters: {
            query?: {
                /** @description Filter pulls by base branch name. Example: `gh-pages`. */
                base?: string;
                /** @description The direction of the sort. Default: `desc` when sort is `created` or sort is not specified, otherwise `asc`. */
                direction?: "asc" | "desc";
                /** @description Filter pulls by head user or head organization and branch name in the format of `user:ref-name` or `organization:ref-name`. For example: `github:new-script-format` or `octocat:test-branch`. */
                head?: string;
                /** @description The page number of the results to fetch. For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                page?: components["parameters"]["page"];
                /** @description The number of results per page (max 100). For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                per_page?: components["parameters"]["per-page"];
                /** @description What to sort results by. `popularity` will sort by the number of comments. `long-running` will sort by date created and will limit the results to pull requests that have been open for more than a month and have had activity within the past month. */
                sort?: "created" | "updated" | "popularity" | "long-running";
                /** @description Either `open`, `closed`, or `all` to filter by state. */
                state?: "open" | "closed" | "all";
            };
            header?: never;
            path: {
                /** @description The account owner of the repository. The name is not case sensitive. */
                owner: components["parameters"]["owner"];
                /** @description The name of the repository without the `.git` extension. The name is not case sensitive. */
                repo: components["parameters"]["repo"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Response */
            200: {
                headers: {
                    Link: components["headers"]["link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["pull-request-simple"][];
                };
            };
            304: components["responses"]["not_modified"];
            422: components["responses"]["validation_failed"];
        };
    };
    "pulls/list-commits": {
        parameters: {
            query?: {
                /** @description The page number of the results to fetch. For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                page?: components["parameters"]["page"];
                /** @description The number of results per page (max 100). For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                per_page?: components["parameters"]["per-page"];
            };
            header?: never;
            path: {
                /** @description The account owner of the repository. The name is not case sensitive. */
                owner: components["parameters"]["owner"];
                /** @description The number that identifies the pull request. */
                pull_number: components["parameters"]["pull-number"];
                /** @description The name of the repository without the `.git` extension. The name is not case sensitive. */
                repo: components["parameters"]["repo"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Response */
            200: {
                headers: {
                    Link: components["headers"]["link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["commit"][];
                };
            };
        };
    };
    "repos/list-releases": {
        parameters: {
            query?: {
                /** @description The page number of the results to fetch. For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                page?: components["parameters"]["page"];
                /** @description The number of results per page (max 100). For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                per_page?: components["parameters"]["per-page"];
            };
            header?: never;
            path: {
                /** @description The account owner of the repository. The name is not case sensitive. */
                owner: components["parameters"]["owner"];
                /** @description The name of the repository without the `.git` extension. The name is not case sensitive. */
                repo: components["parameters"]["repo"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Response */
            200: {
                headers: {
                    Link: components["headers"]["link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["release"][];
                };
            };
            404: components["responses"]["not_found"];
        };
    };
    "users/get-authenticated": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["private-user"] | components["schemas"]["public-user"];
                };
            };
            304: components["responses"]["not_modified"];
            401: components["responses"]["requires_authentication"];
            403: components["responses"]["forbidden"];
        };
    };
    "apps/list-installations-for-authenticated-user": {
        parameters: {
            query?: {
                /** @description The page number of the results to fetch. For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                page?: components["parameters"]["page"];
                /** @description The number of results per page (max 100). For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                per_page?: components["parameters"]["per-page"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description You can find the permissions for the installation under the `permissions` key. */
            200: {
                headers: {
                    Link: components["headers"]["link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        installations: components["schemas"]["installation"][];
                        total_count: number;
                    };
                };
            };
            304: components["responses"]["not_modified"];
            401: components["responses"]["requires_authentication"];
            403: components["responses"]["forbidden"];
        };
    };
    "apps/list-installation-repos-for-authenticated-user": {
        parameters: {
            query?: {
                /** @description The page number of the results to fetch. For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                page?: components["parameters"]["page"];
                /** @description The number of results per page (max 100). For more information, see "[Using pagination in the REST API](https://docs.github.com/rest/using-the-rest-api/using-pagination-in-the-rest-api)." */
                per_page?: components["parameters"]["per-page"];
            };
            header?: never;
            path: {
                /** @description The unique identifier of the installation. */
                installation_id: components["parameters"]["installation-id"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The access the user has to each repository is included in the hash under the `permissions` key. */
            200: {
                headers: {
                    Link: components["headers"]["link"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        repositories: (components["schemas"]["repository"] & {
                            /** @description The custom properties that were defined for the repository. The keys are the custom property names, and the values are the corresponding custom property values. Present for org repos only. */
                            custom_properties?: {
                                [key: string]: unknown;
                            };
                        })[];
                        repository_selection?: string;
                        total_count: number;
                    };
                };
            };
            304: components["responses"]["not_modified"];
            403: components["responses"]["forbidden"];
            404: components["responses"]["not_found"];
        };
    };
}

