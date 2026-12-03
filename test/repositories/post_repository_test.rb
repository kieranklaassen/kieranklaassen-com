require "test_helper"
require "tmpdir"

class PostRepositoryTest < ActiveSupport::TestCase
  setup do
    PostRepository.reset!
  end

  test "loads the complete legacy article set newest first" do
    posts = PostRepository.all

    assert_equal 16, posts.size
    assert_equal "unlocking-ideas", posts.first.slug
    assert_equal "automatically-add-tokens-to-active-record-models", posts.last.slug
    assert_equal posts.map(&:date).sort.reverse, posts.map(&:date)
  end

  test "normalizes comma-separated categories for props" do
    post = PostRepository.all.find { |candidate| candidate.slug == "capturing-flow" }

    assert_equal [ "creativity", "technology", "productivity" ], post.categories
  end

  test "preserves Bridgetown category and date paths" do
    post = PostRepository.all.find { |candidate| candidate.slug == "filtering-noise-with-supercollider" }

    assert_equal "/code,/music/2024/03/04/filtering-noise-with-supercollider/", post.path
    assert_same post, PostRepository.find_by_path(post.path.delete_suffix("/"))
  end

  test "renders trusted embedded HTML and fenced code" do
    soundcloud = PostRepository.all.find { |candidate| candidate.slug == "filtering-noise-with-supercollider" }
    tokenizable = PostRepository.all.find { |candidate| candidate.slug == "automatically-add-tokens-to-active-record-models" }

    assert_includes soundcloud.html, '<iframe width="100%"'
    assert_includes tokenizable.html, '<pre lang="ruby"><code>'
  end

  test "renders the systems article SoundCloud player with a valid external source" do
    post = PostRepository.all.find do |candidate|
      candidate.slug == "systems-structure-and-creative-freedom"
    end
    document = Nokogiri::HTML.fragment(post.html)
    iframe = document.at_css("iframe")
    source = iframe["src"]

    assert_equal "https://w.soundcloud.com/player/", URI(source).then { |uri| "#{uri.scheme}://#{uri.host}#{uri.path}" }
    assert_includes source, "api.soundcloud.com/tracks/151415958"
    refute_includes post.html, "<div]("
  end

  test "every post has required metadata and a unique slug" do
    posts = PostRepository.all

    assert_equal posts.size, posts.map(&:slug).uniq.size
    posts.each do |post|
      assert_predicate post.title, :present?
      assert_predicate post.description, :present?
      assert_instance_of Date, post.date
      assert_match %r{\A/.+/\d{4}/\d{2}/\d{2}/[^/]+/\z}, post.path
    end
  end

  test "marks writing after August 2023 as AI-assisted" do
    posts = PostRepository.all

    assisted, unassisted = posts.partition(&:ai_assisted)

    assert_equal 14, assisted.size
    assert assisted.all? { |post| post.date > Date.new(2023, 8, 31) }
    assert_equal [ "automatically-add-tokens-to-active-record-models", "i-wrote-a-gem-it-runs-instance-methods-in-a-job" ],
      unassisted.map(&:slug).sort
  end

  test "rejects a post without frontmatter" do
    Dir.mktmpdir do |directory|
      path = Pathname(directory).join("invalid.md")
      path.write("Just a body")

      error = assert_raises(PostRepository::InvalidPostError) do
        PostRepository.send(:load_post, path)
      end
      assert_match(/missing YAML frontmatter/, error.message)
    end
  end

  test "rejects invalid dates" do
    Dir.mktmpdir do |directory|
      path = Pathname(directory).join("invalid-date.md")
      path.write(post_source(date: "not-a-date"))

      error = assert_raises(PostRepository::InvalidPostError) do
        PostRepository.send(:load_post, path)
      end
      assert_match(/invalid date/, error.message)
    end
  end

  test "rejects a non-boolean AI-assisted value" do
    Dir.mktmpdir do |directory|
      path = Pathname(directory).join("invalid-ai-assisted.md")
      path.write(post_source(ai_assisted: "yes"))

      error = assert_raises(PostRepository::InvalidPostError) do
        PostRepository.send(:load_post, path)
      end
      assert_match(/ai_assisted must be true or false/, error.message)
    end
  end

  test "rejects duplicate slugs" do
    Dir.mktmpdir do |directory|
      first = Pathname(directory).join("first", "duplicate.md")
      second = Pathname(directory).join("second", "duplicate.md")
      first.dirname.mkpath
      second.dirname.mkpath
      first.write(post_source)
      second.write(post_source)

      error = assert_raises(PostRepository::InvalidPostError) do
        PostRepository.send(:load_all, [ first, second ])
      end
      assert_match(/duplicate post slugs: duplicate/, error.message)
    end
  end

  %w[title date description categories].each do |field|
    {
      "missing" => "",
      "non-string" => "#{field}: 42\n",
      "empty" => "#{field}: \"\"\n",
      "blank" => "#{field}: \"  \"\n"
    }.each do |problem, replacement|
      test "rejects #{field} that is #{problem}" do
        Dir.mktmpdir do |directory|
          path = Pathname(directory).join("invalid-field.md")
          path.write(post_source.sub(/^#{field}: .*\n/, replacement))

          error = assert_raises(PostRepository::InvalidPostError) do
            PostRepository.send(:load_post, path)
          end
          assert_equal "invalid-field.md: #{field} must be a non-empty string", error.message
        end
      end
    end
  end

  {
    "a list" => "- title",
    "a scalar" => "Just text",
    "only a comment" => "# title: Test post",
    "empty" => ""
  }.each do |description, frontmatter|
    test "rejects frontmatter that is #{description}" do
      Dir.mktmpdir do |directory|
        path = Pathname(directory).join("invalid-frontmatter.md")
        path.write("---\n#{frontmatter}\n---\n\nBody\n")

        error = assert_raises(PostRepository::InvalidPostError) do
          PostRepository.send(:load_post, path)
        end
        assert_equal "invalid-frontmatter.md: frontmatter must be a mapping", error.message
      end
    end
  end

  test "reads the posts again on every call in development" do
    with_post_in_environment("development") do |path|
      assert_equal [ "Test post" ], PostRepository.all.map(&:title)

      path.write(post_source.sub("Test post", "Second reading"))
      assert_equal [ "Second reading" ], PostRepository.all.map(&:title)

      path.write(post_source.sub("Test post", "Third reading"))
      assert_equal [ "Third reading" ], PostRepository.all.map(&:title)
    end
  end

  %w[test production].each do |environment|
    test "keeps the first reading of the posts in #{environment}" do
      with_post_in_environment(environment) do |path|
        assert_equal [ "Test post" ], PostRepository.all.map(&:title)

        path.write(post_source.sub("Test post", "Second reading"))
        assert_equal [ "Test post" ], PostRepository.all.map(&:title)
      end
    end
  end

  private

  def with_post_in_environment(environment)
    original_environment = Rails.env
    original_root = Rails.root

    Dir.mktmpdir do |directory|
      path = Pathname(directory).join("content/posts/post.md")
      path.dirname.mkpath
      path.write(post_source)
      Rails.application.config.root = directory
      Rails.env = environment

      yield path
    ensure
      Rails.env = original_environment
      Rails.application.config.root = original_root
      PostRepository.reset!
    end
  end

  def post_source(date: "2026-06-25", ai_assisted: false)
    <<~MARKDOWN
      ---
      title: Test post
      date: "#{date}"
      categories: testing
      description: A test post.
      ai_assisted: #{ai_assisted.inspect}
      ---

      Body
    MARKDOWN
  end
end
